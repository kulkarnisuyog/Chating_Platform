// Browser feasibility boundary. Only public wire data can be sent between instances.
export interface TemporaryClient {
  readonly keyPackage: Uint8Array;
  invite(recipient: Uint8Array): Promise<Uint8Array>;
  add(recipient: Uint8Array): Promise<{commit: Uint8Array; welcome: Uint8Array}>;
  remove(index: number): Promise<Uint8Array>;
  update(): Promise<Uint8Array>;
  resume(mode: "direct" | "detached"): void;
  apply(commit: Uint8Array): Promise<void>;
  join(welcome: Uint8Array): Promise<void>;
  send(plaintext: Uint8Array): Promise<Uint8Array>;
  receive(envelope: Uint8Array): Promise<Uint8Array>;
  dispose(): void;
}

export type ClientFactory = (identity: string) => Promise<TemporaryClient>;
export class Rejected extends Error {}
