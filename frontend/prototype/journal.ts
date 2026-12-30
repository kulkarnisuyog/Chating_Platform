import { clientStateEncoder, clientStateDecoder, type ClientState, encode, decode } from "ts-mls";
import type { Final, Head, Intent, Kind } from "../src/shared/identity/checkpoint";
import { hex, utf8 } from "../src/shared/identity/statement";
import { keyFor, transaction } from "./vault";
import { buffers } from "./roundtrip";

export const digest = async (value: Uint8Array) =>
  hex(await crypto.subtle.digest("SHA-256", value as Uint8Array<ArrayBuffer>));
export const uuid = () => crypto.randomUUID();
export function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error("Continuity check failed");
}
type Sealed = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
export type Journal = {
  tag: string; head: Head; group: string; box: Sealed;
  intent?: Intent; proof?: Final & { signature: string }; deliver?: boolean;
};
export type Output = { kind: Kind; frame: string; operation: string };
type Metadata = { seen: string[]; output?: Output };
export const read = (db: IDBDatabase): Promise<Journal | undefined> => transaction(db, s => s.get("journal"));

export function replace(db: IDBDatabase, prev: Journal | undefined, data: Journal, fault = "") {
  // Compare and swap in the same transaction. No async crypto inside IDB.
  const next = { ...data, tag: uuid() };
  return new Promise<Journal>((resolve, reject) => {
    // A second store participates in the same atomic write. The rehearsal
    // records only a commitment, never history. Prepare all encrypted bytes first.
    const tx = db.transaction(["vault", "observations"], "readwrite", { durability: "strict" });
    const store = tx.objectStore("vault");
    const get = store.get("journal");
    get.onsuccess = () => {
      if (get.result?.tag !== prev?.tag) return tx.abort();
      try {
        const save = store.put(next, "journal");
        if (next.proof && !prev?.proof) {
          tx.objectStore("observations").add({ staged: next.head.commitment });
        }
        if (fault === "quota") throw new DOMException("Quota", "QuotaExceededError");
        if (fault === "abort") save.onsuccess = () => tx.abort();
      } catch (e) { tx.abort(); reject(e); }
    };
    tx.onabort = () => reject(tx.error ?? new Error("Aborted state write"));
    tx.oncomplete = () => resolve(next);
  });
}

export async function commitment(aad: Uint8Array, box: Sealed) {
  return digest(utf8([await digest(aad), hex(box.iv.buffer), await digest(new Uint8Array(box.ciphertext))]));
}

export async function seal(db: IDBDatabase, state: ClientState, meta: Metadata, additionalData: Uint8Array<ArrayBuffer>) {
  const key = await keyFor(db);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = encode(clientStateEncoder, state);
  const suffix = utf8([meta]);
  const plain = new Uint8Array(4 + bytes.length + suffix.length);
  new DataView(plain.buffer).setUint32(0, bytes.length);
  plain.set(bytes, 4);
  plain.set(suffix, 4 + bytes.length);
  bytes.fill(0);
  suffix.fill(0);
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, plain);
    await transaction(db, s => s.add({ iv: hex(iv.buffer) }), "observations");
    return { iv, ciphertext };
  } finally { plain.fill(0); }
}

export async function unpack(db: IDBDatabase, j: Journal, additionalData: Uint8Array<ArrayBuffer>) {
  ensure(await commitment(additionalData, j.box) === j.head.commitment);
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: j.box.iv, additionalData }, await keyFor(db), j.box.ciphertext));
  try {
    const end = 4 + new DataView(plain.buffer).getUint32(0);
    const [meta]: [Metadata] = JSON.parse(new TextDecoder().decode(plain.subarray(end)));
    const decoded = decode(clientStateDecoder, plain.subarray(4, end));
    ensure(decoded);
    const state = structuredClone(decoded);
    const owned = buffers(state);
    ensure(!owned.has(plain.buffer) && hex(state.groupContext.groupId.slice().buffer) === j.group);
    return { state, meta, dispose: () => owned.forEach(b => new Uint8Array(b).fill(0)) };
  } finally { plain.fill(0); }
}
