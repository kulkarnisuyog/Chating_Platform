import { ApiError, result, send } from "../api/http";
import { activate, pending, readLocal, reserve, type Local, type Owner } from "./store";
import { hex, statement, utf8, type Challenge } from "./statement";

const path = "/devices/current/identity";
type Status = Owner & {
  identity: string; public_key: string | null; session: string; status: "new" | "pending" | "registered";
};
export type State = "new" | "pending" | "registered" | "blocked";
export type Access = Owner & { session: string; token: string; check(): void };

export function params(r: Pick<Local, "account" | "device" | "identity" | "public_key" | "version" | "iv">) {
  return { name: "AES-GCM", iv: r.iv, additionalData: utf8([
    "Frap-E signing key", r.version, r.account, r.device, r.identity, "Ed25519", r.public_key,
  ]) };
}

async function create(info: Status) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  const fields = {
    account: info.account, device: info.device, identity: info.identity, version: 1 as const,
    public_key: hex(await crypto.subtle.exportKey("raw", pair.publicKey)),
    iv: crypto.getRandomValues(new Uint8Array(12)),
  };
  // Web Crypto wraps the generated key directly. Never expose PKCS#8 to application code.
  const sealed = await crypto.subtle.wrapKey("pkcs8", pair.privateKey, key, params(fields));
  await reserve({ ...fields, key, sealed, status: "pending" });
}

async function sign(local: Local, bytes: Uint8Array<ArrayBuffer>, access: Access) {
  access.check();
  if (local.version !== 1 || local.key.extractable || local.iv.length !== 12) throw new Error("Invalid record");
  const privateKey = await crypto.subtle.unwrapKey("pkcs8", local.sealed, local.key,
    params(local), "Ed25519", false, ["sign"]);
  access.check();
  const signature = await crypto.subtle.sign("Ed25519", privateKey, bytes);
  const raw = Uint8Array.from(local.public_key.match(/../g) ?? [], x => parseInt(x, 16));
  const publicKey = await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]);
  if (!await crypto.subtle.verify("Ed25519", publicKey, signature, bytes)) throw new Error("Key mismatch");
  access.check();
  return hex(signature);
}

// Called only under the authentication lock. Never retain a signing handle between operations.
export async function enrollment(access: Access, enroll: boolean): Promise<State> {
  if (location.protocol !== "https:" || (await pending(access.account)).length) return "blocked";
  async function request<T extends Status>(suffix: string, data?: object) {
    access.check();
    const info = await result<T>(await send(path + suffix, {
      signal: AbortSignal.timeout(10_000),
      ...(data && { method: "POST", headers: { "X-Relay-CSRF": "1" }, body: JSON.stringify(data) }),
    }, access.token));
    access.check();
    if (info.account !== access.account || info.device !== access.device || info.session !== access.session)
      throw new Error("Identity owner changed");
    return info;
  }
  try {
    const info = await request<Status>("");
    let local = await readLocal(access);
    if (!local) {
      if (info.status !== "new") return "blocked";
      if (!enroll) return "new";
      await create(info);
      local = await readLocal(access);
    }
    if (!local || local.account !== access.account || local.device !== access.device ||
        (info.status !== "new" && (info.identity !== local.identity || info.public_key !== local.public_key)) ||
        (local.status === "registered" && info.status !== "registered")) return "blocked";
    try {
      await sign(local, utf8(["Frap-E local key check", 1, crypto.randomUUID()]), access);
    } catch { return "blocked"; }
    if (info.status !== "registered") {
      if (!enroll) return "pending";
      const { identity, public_key } = local;
      const c = await request<Challenge & Status>("/challenge", { identity, public_key });
      if (c.identity !== identity || c.public_key !== public_key || c.status !== "pending" ||
          !/^[a-f0-9]{64}$/.test(c.nonce) || !Number.isSafeInteger(c.expires)) return "blocked";
      const signature = await sign(local, statement(location.origin, c), access);
      const saved = await request<Status>("", { challenge_id: c.challenge_id, nonce: c.nonce, signature });
      if (saved.identity !== identity || saved.public_key !== public_key || saved.status !== "registered")
        return "blocked";
    }
    if (local.status === "pending") await activate(local);
    return "registered";
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return "blocked";
    throw error;
  }
}
