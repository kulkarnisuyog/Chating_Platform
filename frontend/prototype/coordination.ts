// Isolated synthetic harness. Nothing from this entry point ships with Next.
import {
  createApplicationMessage, createCommit, decode, defaultCredentialTypes, encode, generateKeyPackage,
  joinGroup, mlsMessageDecoder, mlsMessageEncoder, processMessage, protocolVersions, wireformats,
} from "ts-mls";
import { BrowserSession } from "../src/shared/auth/session";
import { signCheckpoint, type Head, type Intent, type Kind, type Statement } from "../src/shared/identity/checkpoint";
import { pending, type Binding } from "../src/shared/identity/store";
import { utf8 } from "../src/shared/identity/statement";
import { audit, observedContext } from "./storedPeer";
import { hex, payload } from "./interop";
import { openVault, transaction } from "./vault";
import { commitment, digest, ensure, read, replace, seal, unpack, uuid, type Journal } from "./journal";

const root = "/state-checkpoints";
type Status = Omit<Head, "generation"> & {
  kind?: Kind; input_hash?: string;
  status: string; operation?: string; reservation?: string; execute_once?: boolean;
  receipt?: { operation: string; revision: number; commitment: string; signature: string };
};
const session = new BrowserSession(() => {});
const started = session.start().then(() => session.ready);
const bytes = (s: string) => Uint8Array.from(s.match(/../g) ?? [], b => parseInt(b, 16));
const codec = (s: string) => decode(mlsMessageDecoder, bytes(s));
const name = (id: string) => "frape-checkpoint-" + id;
const pairs = new Map<string, Awaited<ReturnType<typeof generateKeyPackage>>>();
const kinds: Record<string, Kind> = { text: "send", readText: "receive", update: "commit-out", apply: "commit-in" };

async function run(id: string, command: string, frame = "", fault = "") {
  await started;
  const pause = async (point: string) => {
    if (fault !== point) return;
    document.title = "paused-" + point;
    await new Promise<void>(resolve => window.addEventListener("resume-transition", () => resolve(), { once: true }));
  };
  const db = await openVault(name(id));
  try {
    if (command === "audit") return await audit(db);
    if (command === "stagedCount") {
      const staged = (await transaction(db, s => s.getAll(), "observations")).filter(x => x.staged);
      const journal = await read(db);
      ensure(journal && journal.head.revision === staged.length);
      if (staged.length) ensure(staged.at(-1).staged === journal.head.commitment);
      return String(staged.length);
    }
    if (command === "count") return String((await transaction(db, s => s.getAll(), "observations"))
      .filter(x => x.execution).length);
    if (command === "logout") { await session.logout(); return "ok"; }
    if (command === "revoke") { await session.revokeCurrentDevice(); return "ok"; }
    const owner = await session.request<Binding & { status: string }>("/devices/current/identity");
    ensure(owner.status === "registered");
    // State first, then short auth operations. Authentication never takes a state lock.
    return await navigator.locks.request(["frape-state", owner.account, owner.device, id].join("/"), async () => {
      async function current() {
        const info = await session.request<typeof owner>("/devices/current/identity");
        ensure(info.account === owner.account && info.device === owner.device && info.identity === owner.identity &&
          info.status === "registered" && info.public_key === owner.public_key && !(await pending(owner.account)).length);
      }
      await current();
      const context = await observedContext(db);
      const generation = (await session.request<{ generation: string }>(root + "/generation")).generation;
      const path = root + "/" + id;
      const status = (suffix = "") => session.request<Status>(path + suffix, { signal: AbortSignal.timeout(10000) });
      const signed = async (s: Statement) => {
        return { ...s.body, signature: await signCheckpoint(owner, s, session) };
      };
      const post = (action: Statement["action"], data: object) =>
        session.request<Status>((action === "initialize" ? root : path) + "/" + action, {
          method: "POST", headers: { "X-Relay-CSRF": "1" }, body: JSON.stringify(data),
          signal: AbortSignal.timeout(10000),
        });
      const submit = async (s: Statement) => post(s.action, await signed(s));
      const aad = (group: string, revision: number) =>
        utf8(["Frap-E synthetic state", 1, owner.account, owner.device, owner.identity, id, generation, group, revision]);
      const validate = (remote: Status, head: Head) => ensure(remote.state === id && head.state === id &&
        head.generation === generation && remote.revision === head.revision && remote.commitment === head.commitment);
      const expectReady = (remote: Status, head: Head) => {
        validate(remote, head);
        ensure(remote.status === "READY");
      };
      let record = await read(db);
      if (command === "package") {
        ensure(!record);
        const pair = await generateKeyPackage({ cipherSuite: context.cipherSuite,
          credential: { credentialType: defaultCredentialTypes.basic, identity: utf8(["synthetic", id]) } });
        pairs.set(id, pair);
        return hex(encode(mlsMessageEncoder, { version: protocolVersions.mls10,
          wireformat: wireformats.mls_key_package, keyPackage: pair.publicPackage }));
      }
      if (command === "join") {
        const pair = pairs.get(id);
        const welcome = codec(frame);
        ensure(pair && !record && welcome?.wireformat === wireformats.mls_welcome);
        pairs.delete(id);
        const state = await joinGroup({ context, welcome: welcome.welcome,
          keyPackage: pair.publicPackage, privateKeys: pair.privatePackage });
        const group = hex(state.groupContext.groupId);
        const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        await transaction(db, s => s.add(key, "key"));
        const box = await seal(db, state, { seen: [] }, aad(group, 0));
        const head = { state: id, generation, revision: 0, commitment: await commitment(aad(group, 0), box) };
        await replace(db, undefined, { head, group, box, tag: "" });
        expectReady(await submit({ action: "initialize", body: head }), head);
        return "ok";
      }
      ensure(record && record.head.generation === generation && record.head.state === id);
      const group = record.group;
      const open = (j: Journal) => unpack(db, j, aad(group, j.head.revision));
      async function confirm(j: Journal): Promise<Journal> {
        const proof = j.proof;
        ensure(proof && proof.successor === j.head.commitment && proof.revision + 1 === j.head.revision);
        const staged = await open(j);
        try { ensure(staged.meta.output?.operation === proof.operation); }
        finally { staged.dispose(); }
        let response = await status("/operations/" + proof.operation);
        if (response.status === "ARMED") {
          ensure(response.operation === proof.operation && response.reservation === proof.reservation);
          validate(response, proof);
          response = await post("finalize", proof);
        }
        expectReady(response, j.head);
        ensure(response.receipt?.operation === proof.operation && response.receipt.signature === proof.signature &&
          response.receipt.revision === j.head.revision && response.receipt.commitment === j.head.commitment);
        await pause("finalized");
        return replace(db, j, { ...j, proof: undefined, deliver: true });
      }

      async function release(j: Journal, retry = false) {
        ensure(retry || j.deliver);
        await pause("activated");
        const saved = await open(j);
        try {
          const output = saved.meta.output;
          ensure(output);
          if (retry) ensure(output.kind === "send" && output.operation === frame);
          const latest = await status("/operations/" + output.operation);
          expectReady(latest, j.head);
          ensure(latest.receipt?.operation === output.operation && latest.receipt.commitment === j.head.commitment);
          await current();
          if (!retry) await replace(db, j, { ...j, deliver: false });
          await pause("released");
          if (output.kind === "receive") ensure(output.frame === hex(payload));
          return output.kind === "receive" || output.kind === "commit-in" ? "ok" : output.frame;
        } finally { saved.dispose(); }
      }

      if (command === "recover") {
        if (record.proof) record = await confirm(record);
        if (record.deliver) return release(record);
        const remote = await status();
        validate(remote, record.head);
        // A matching revision alone does not authenticate the local bytes.
        const verified = await open(record);
        verified.dispose();
        if (remote.status === "RESERVED") {
          ensure(record.intent && record.intent.operation === remote.operation && remote.reservation);
          expectReady(await submit({ action: "cancel", body: { ...record.intent, reservation: remote.reservation } }),
            record.head);
        } else expectReady(remote, record.head);
        if (record.intent) await replace(db, record, { ...record, intent: undefined });
        return "ready";
      }
      ensure(!record.intent && !record.proof && !record.deliver);
      const head = record.head;
      expectReady(await status(), head);
      // Synthetic delivery can request the exact last ciphertext by operation ID.
      // Never invoke MLS or release receive-side plaintext on this path.
      if (command === "redeliver") return release(record, true);
      const loaded = await open(record);
      try {
        const { state, meta } = loaded;
        if (command === "check") return "ready";
        const kind = kinds[command];
        ensure(kind);
        const incoming = kind === "receive" || kind === "commit-in";
        const input_hash = await digest(incoming ? bytes(frame) : crypto.getRandomValues(new Uint8Array(32)));
        if (incoming && meta.seen.includes(input_hash)) return "duplicate";
        const message = incoming ? codec(frame) : undefined;
        if (incoming && (!message || (message.wireformat !== wireformats.mls_private_message &&
            message.wireformat !== wireformats.mls_public_message))) return "malformed";
        const intent: Intent = { ...head, kind, input_hash, operation: uuid() };
        await pause("before");
        const marker = await replace(db, record, { ...record, intent });
        await pause("marked");
        const reserved = await submit({ action: "reserve", body: intent });
        validate(reserved, head);
        ensure(reserved.status === "RESERVED" && reserved.reservation && reserved.operation === intent.operation);
        const body = { ...intent, reservation: reserved.reservation };
        await pause("reserved");
        const grant = await submit({ action: "authorize", body });
        validate(grant, head);
        ensure(grant.execute_once === true && grant.status === "ARMED" && grant.reservation === body.reservation &&
               grant.operation === body.operation && grant.input_hash === input_hash && grant.kind === kind);
        await pause("armed");
        await current();
        const live = await status();
        validate(live, head);
        ensure(live.status === "ARMED" && live.operation === body.operation && (await read(db))?.tag === marker.tag);
        await transaction(db, s => s.add({ execution: body.operation }), "observations");
        let output = "";
        let next;
        if (kind === "send") {
          const result = await createApplicationMessage({ state, context, message: payload });
          next = result;
          output = hex(encode(mlsMessageEncoder, result.message));
        } else if (kind === "commit-out") {
          const result = await createCommit({ state, context });
          next = result;
          output = hex(encode(mlsMessageEncoder, result.commit));
        } else {
          ensure(message && (message.wireformat === wireformats.mls_private_message ||
            message.wireformat === wireformats.mls_public_message));
          try {
            const result = await processMessage({ state, context, message,
              callback: event => event.kind === "commit" && kind === "commit-in" ? "accept" : "reject" });
            if (result.kind === "applicationMessage") {
              ensure(kind === "receive");
              output = hex(result.message);
            } else ensure(kind === "commit-in" && result.kind === "newState" &&
              result.actionTaken === "accept" && result.newState.groupContext.epoch === state.groupContext.epoch + 1n);
            meta.seen.push(input_hash);
            next = result;
          } catch {
            await submit({ action: "reject", body });
            return "rejected";
          }
        }
        next.consumed.forEach(b => b.fill(0));
        await pause("executed");
        const revision = head.revision + 1;
        const box = await seal(db, next.newState, { seen: meta.seen,
          output: { operation: intent.operation, kind, frame: output } }, aad(group, revision));
        const successor = await commitment(aad(group, revision), box);
        const signature = await signCheckpoint(owner, { action: "finalize", body: { ...body, successor } }, session);
        const staged = await replace(db, marker, { group, tag: "", box, head: { ...head, revision, commitment: successor },
          proof: { ...body, successor, signature } }, fault);
        await pause("staged");
        return await release(await confirm(staged));
      } finally { loaded.dispose(); }
    });
  } finally { db.close(); }
}

Object.assign(window, { runCheckpoint: run });
