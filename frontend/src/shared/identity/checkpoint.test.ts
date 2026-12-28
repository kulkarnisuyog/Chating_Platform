import { afterEach, expect, it, vi } from "vitest";
import { checkpointBytes, signCheckpoint, type Statement } from "./checkpoint";
import { BrowserSession } from "../auth/session";

const id = () => crypto.randomUUID();
const owner = { account: id(), identity: id(), device: id(), public_key: "01".repeat(32) };
const head = { state: id(), generation: id(), revision: 0, commitment: "02".repeat(32) };
const intent = { ...head, operation: id(), kind: "send" as const, input_hash: "03".repeat(32) };
const reserved = { ...intent, reservation: id() };
const final = { ...reserved, successor: "04".repeat(32) };

afterEach(() => vi.unstubAllGlobals());

it("encodes only domain-separated checkpoint statements", () => {
  vi.stubGlobal("location", { origin: "https://localhost:8080" });
  const encoded = checkpointBytes(owner, { action: "finalize", body: final });
  expect(JSON.parse(new TextDecoder().decode(encoded))).toEqual([
    "Frap-E checkpoint", 1, location.origin, "finalize", owner.account, owner.device, owner.identity,
    head.generation, head.state, 0, head.commitment, intent.operation, reserved.reservation,
    "send", intent.input_hash, 1, final.successor,
  ]);
});

it("rejects malformed statements before accessing a signing key", async () => {
  for (const [action, body] of [
    ["sign", head], ["register", head], ["initialize", { ...head, revision: 1 }],
    ["reserve", { ...intent, kind: "arbitrary" }], ["authorize", intent],
    ["finalize", reserved], ["cancel", final], ["reject", reserved],
    ["retire", { ...head, bytes: "untrusted" }], ["initialize", { ...head, commitment: "data" }],
    ["finalize", { ...final, successor: head.commitment }],
  ]) {
    await expect(signCheckpoint(owner, { action, body } as Statement, new BrowserSession(() => {})))
      .rejects.toThrow("Invalid checkpoint");
  }
});
