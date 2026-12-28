import type { Binding } from "./store";

export type Challenge = Binding & {
  session: string; challenge_id: string; nonce: string; expires: number;
};
export const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data),
  b => b.toString(16).padStart(2, "0")).join("");
export const utf8 = (parts: unknown[]) => new TextEncoder().encode(JSON.stringify(parts));

export function statement(origin: string, c: Challenge) {
  const credential = utf8(["Frap-E device", 1, c.account, c.device, c.identity]);
  return utf8(["Frap-E device enrollment", 1, origin, c.account, c.device, c.session,
    c.identity, "Ed25519", c.public_key, hex(credential.buffer), c.challenge_id, c.nonce, c.expires]);
}
