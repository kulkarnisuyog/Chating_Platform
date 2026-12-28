// Synthetic single-writer probe. Never import into the application.
import { type ClientState, clientStateDecoder, clientStateEncoder, decode, encode } from "ts-mls";
import { buffers } from "./roundtrip";
import { hex } from "./interop";

export interface Scope { account: string; device: string; group: string }
interface RecordData { version: number; iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer }
export class Blocked extends Error {}

export function openVault(name = "frape-synthetic-only"): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("vault");
      req.result.createObjectStore("observations", { autoIncrement: true });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

// A request's success is too early. Only transaction completion permits release.
export function transaction<T>(db: IDBDatabase, run: (s: IDBObjectStore) => IDBRequest<T>,
                               store = "vault", fault = ""): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite", { durability: "strict" });
    tx.onabort = () => reject(tx.error ?? new Blocked("aborted"));
    try {
      const request = run(tx.objectStore(store));
      if (fault === "quota") throw new DOMException("Synthetic quota", "QuotaExceededError");
      if (fault === "abort") request.onsuccess = () => tx.abort();
      tx.oncomplete = () => resolve(request.result);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

function parameters(scope: Scope, version: number, iv: Uint8Array<ArrayBuffer>) {
  const data = ["Frap-E synthetic MLS", 1, scope.account, scope.device, scope.group, version];
  return { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify(data)) };
}

export async function keyFor(db: IDBDatabase) {
  const key: CryptoKey = await transaction(db, s => s.get("key"));
  if (!key || key.extractable || key.algorithm.name !== "AES-GCM") throw new Blocked("missing key");
  return key;
}

export async function save(db: IDBDatabase, scope: Scope, state: ClientState,
                           version: number, fault = "") {
  if (hex(state.groupContext.groupId) !== scope.group) throw new Blocked("wrong group");
  if (version === 1) {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await transaction(db, s => s.add(key, "key"));
  }
  const key = await keyFor(db);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encode(clientStateEncoder, state);
  try {
    const sealed = await crypto.subtle.encrypt(parameters(scope, version, iv), key, plain as Uint8Array<ArrayBuffer>);
    await transaction(db, s => s.add({ iv: hex(iv) }), "observations");
    const record: RecordData = { version, iv, sealed };
    await transaction(db, s => version === 1 ? s.add(record, "state") : s.put(record, "state"), "vault", fault);
  } finally {
    plain.fill(0);
  }
}

export async function load(db: IDBDatabase, scope: Scope) {
  const record: RecordData | undefined = await transaction(db, s => s.get("state"));
  if (!record) throw new Blocked("missing state");
  if ("pending" in record) throw new Blocked("pending");
  const { version, iv, sealed } = record;
  if (!Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER ||
      !(iv instanceof Uint8Array) || iv.length !== 12 || !(sealed instanceof ArrayBuffer))
    throw new Blocked("invalid record");
  const key = await keyFor(db);
  const plain = new Uint8Array(await crypto.subtle.decrypt(parameters(scope, version, iv), key, sealed));
  try {
    const decoded = decode(clientStateDecoder, plain);
    if (!decoded) throw new Blocked("decode");
    const state = structuredClone(decoded);
    const owned = buffers(state);
    if (owned.has(plain.buffer) || hex(state.groupContext.groupId) !== scope.group)
      throw new Blocked("invalid restoration");
    return { state, version, dispose: () => owned.forEach(b => new Uint8Array(b).fill(0)) };
  } finally {
    plain.fill(0);
  }
}
