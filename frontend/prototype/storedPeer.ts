import {
  type MlsContext, createApplicationMessage, createCommit, decode, defaultCredentialTypes,
  encode, generateKeyPackage, joinGroup, mlsMessageDecoder, mlsMessageEncoder,
  processMessage, protocolVersions, unsafeTestingAuthenticationService, wireformats,
} from "ts-mls";
import { suite } from "./adapter";
import { hex, payload } from "./interop";
import { Blocked, keyFor, load, openVault, save, transaction, type Scope } from "./vault";

// Test instrumentation only. Observe both private content and sender data.
// Compare fingerprints across browser processes without exporting any key bytes.
// The audit log never controls whether encryption may proceed.
export async function observedContext(db: IDBDatabase): Promise<MlsContext> {
  const cipherSuite = await suite();
  const { hpke } = cipherSuite;
  const fingerprint = async (bytes: Uint8Array) =>
    hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)));
  const provider = Object.create(hpke) as typeof hpke;
  provider.encryptAead = async (key, nonce, aad, plaintext) => {
    const entry = { key: await fingerprint(key), nonce: await fingerprint(nonce), groupInfo: aad === undefined };
    await transaction(db, s => s.add(entry), "observations");
    return hpke.encryptAead(key, nonce, aad, plaintext);
  };
  return { cipherSuite: { ...cipherSuite, hpke: provider }, authService: unsafeTestingAuthenticationService };
}

export async function audit(db: IDBDatabase) {
  const entries = await transaction(db, s => s.getAll(), "observations");
  for (const field of ["key", "nonce", "iv"]) {
    const values = entries.map(e => e[field]).filter(Boolean);
    if (new Set(values).size !== values.length) throw new Error("Duplicate " + field);
  }
  const counts = entries.filter(e => e.key && !e.groupInfo).length + "/" + entries.filter(e => e.iv).length;
  const groups = entries.filter(e => e.groupInfo).length;
  return groups ? counts + "/group-info=" + groups : counts;
}

// A navigation destroys this page without resuming the suspended operation.
function suspend() {
  document.title = "transition suspended";
  return new Promise<never>(() => {});
}

async function change(db: IDBDatabase, scope: Scope, context: MlsContext,
                      op: string, bytes: Uint8Array, fault: string) {
  const current = await load(db, scope);
  const { state, version } = current;
  try {
    if (op === "check") return "ok";
    if (fault === "before") throw new Blocked("before");
    // Retire the old state durably BEFORE the first use of a message key.
    // An interrupted transition may lose the group. Never retry from old state.
    await transaction(db, s => s.put({ pending: true }, "state"));
    if (fault === "reserved") throw new Blocked("reserved");
    const finish = async (result: { newState: typeof state; consumed: Uint8Array[] }) => {
      result.consumed.forEach(bytes => bytes.fill(0));
      if (fault === "pause-before-write") await suspend();
      if (fault === "encrypted") throw new Blocked("encrypted");
      await save(db, scope, result.newState, version + 1, fault);
      if (fault === "pause-after-write") await suspend();
      if (fault === "committed") throw new Blocked("committed");
    };
    if (op === "update") {
      const result = await createCommit({ state, context });
      await finish(result);
      return hex(encode(mlsMessageEncoder, result.commit));
    }
    if (op === "readText" || op === "readBinary") {
      const message = decode(mlsMessageDecoder, bytes);
      if (!message || message.wireformat !== wireformats.mls_private_message) throw new Error("Bad frame");
      const result = await processMessage({ state, context, message });
      const expected = op === "readText" ? payload : binary;
      if (result.kind !== "applicationMessage" || hex(result.message) !== hex(expected))
        throw new Error("Incorrect message");
      await finish(result);
      return "ok";
    }
    if (op !== "text" && op !== "binary") throw new Error("Unexpected operation");
    const result = await createApplicationMessage({ state, context, message: op === "text" ? payload : binary });
    await finish(result);
    return hex(encode(mlsMessageEncoder, result.message));
  } finally {
    current.dispose();
  }
}

const binary = Uint8Array.of(0, 255, 128, 0, 42);

export async function startStoredPeer(group: string) {
  const scope = { account: "synthetic-bob", device: "synthetic-device", group };
  let pair: Awaited<ReturnType<typeof generateKeyPackage>> | undefined;
  return async (command: string, frame = "") => {
    let db: IDBDatabase | undefined;
    try {
      const [op, fault = ""] = command.split(":");
      db = await openVault();
      if (op === "audit") return await audit(db);
      if (op === "group") return scope.group;
      if (op === "erase") {
        await transaction(db, s => s.delete(fault));
        return "ok";
      }
      if (op === "mutate") {
        const record = await transaction(db, s => s.get("state"));
        if (fault === "version") record.version++;
        else if (fault === "iv") record.iv[0] ^= 1;
        else new Uint8Array(record.sealed)[0] ^= 1;
        await transaction(db, s => s.put(record, "state"));
        return "ok";
      }
      if (op === "export") {
        await crypto.subtle.exportKey("raw", await keyFor(db));
        throw new Error("Wrapping key export succeeded");
      }
      const context = await observedContext(db);
      if (op === "package") {
        pair = await generateKeyPackage({
          cipherSuite: context.cipherSuite,
          credential: { credentialType: defaultCredentialTypes.basic, identity: new TextEncoder().encode(scope.account) },
        });
        return hex(encode(mlsMessageEncoder, {
          version: protocolVersions.mls10, wireformat: wireformats.mls_key_package, keyPackage: pair.publicPackage,
        }));
      }
      const bytes = Uint8Array.from(frame.match(/../g) ?? [], pair => parseInt(pair, 16));
      if (op === "join") {
        const message = decode(mlsMessageDecoder, bytes);
        if (!pair || message?.wireformat !== wireformats.mls_welcome) throw new Error("Expected Welcome");
        const state = await joinGroup({
          context, welcome: message.welcome, keyPackage: pair.publicPackage, privateKeys: pair.privatePackage,
        });
        pair = undefined;
        scope.group = hex(state.groupContext.groupId);
        await save(db, scope, state, 1);
        return "ok";
      }
      const expected = { ...scope };
      if (fault === "account" || fault === "device" || fault === "group") expected[fault] += "-other";
      return await change(db, expected, context, op, bytes, fault);
    } catch (error) {
      if (error instanceof Blocked) return "blocked " + error.message;
      if (error instanceof DOMException) return "blocked " + error.name;
      throw error;
    } finally {
      db?.close();
    }
  };
}
