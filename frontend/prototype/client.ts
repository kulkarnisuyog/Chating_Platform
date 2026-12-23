// Browser feasibility boundary. Only public wire data can be sent between instances.
export interface TemporaryClient {
  readonly keyPackage: Uint8Array;
  invite(recipient: Uint8Array): Promise<Uint8Array>;
  join(welcome: Uint8Array): Promise<void>;
  send(plaintext: Uint8Array): Promise<Uint8Array>;
  receive(envelope: Uint8Array): Promise<Uint8Array>;
  dispose(): void;
}

export type ClientFactory = (identity: string) => Promise<TemporaryClient>;
export class Rejected extends Error {}
