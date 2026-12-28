import { get, keys } from "idb-keyval";

export type Owner = { account: string; device: string };
export type Binding = Owner & { identity: string; public_key: string };
export type Local = Binding & {
  version: 1; key: CryptoKey; iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer;
  status: "pending" | "registered";
};

const slot = (o: Owner) => "frape.identity." + o.account + "." + o.device;
const marker = (o: Owner) => "frape.forget." + o.account + "." + o.device;

// BrowserSession has opened the coordination database and holds relay-auth.
// Wait for transaction completion, including on browsers with relaxed defaults.
function commit(change: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("keyval-store");
    open.onupgradeneeded = () => open.transaction!.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("keyval", "readwrite", { durability: "strict" });
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("Identity storage unavailable"));
        try { change(tx.objectStore("keyval")); }
        catch (error) { tx.abort(); reject(error); }
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export const readLocal = (o: Owner) => get<Local>(slot(o));
export const reserve = (r: Local) => commit(s => s.add(r, slot(r)));
export const activate = (r: Local) => commit(s => s.put({ ...r, status: "registered" }, slot(r)));
export const forget = (o: Owner) => commit(s => {
  s.put(true, marker(o));
  s.delete(slot(o));
});
export const forgotten = (o: Owner) => commit(s => s.delete(marker(o)));
export const erase = (o: Owner) => commit(s => s.delete(slot(o)));

async function deviceIds(prefix: string) {
  return (await keys<string>()).filter(k => typeof k === "string" && k.startsWith(prefix))
    .map(k => k.slice(prefix.length)).filter(id => /^[0-9a-f-]{36}$/.test(id));
}

export const pending = (account: string) => deviceIds("frape.forget." + account + ".");
export const storedDevices = (account: string) => deviceIds("frape.identity." + account + ".");
