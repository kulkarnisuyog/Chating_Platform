import { temporaryClient } from "./adapter";
import { Rejected, type TemporaryClient } from "./client";
import { checkVectors } from "./vectors";
import { startBrowserPeer } from "./interop";
import { singleton } from "./singleton";
import { startStoredPeer } from "./storedPeer";

async function mustReject(operation: () => Promise<unknown>) {
  try {
    await operation();
  } catch (error) {
    if (error instanceof Rejected) return;
    throw error;
  }
  throw new Error("Unexpected acceptance");
}

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function exchange(scenario: string) {
  const clients: TemporaryClient[] = [];
  async function create(id: string) {
    const client = await temporaryClient(id);
    clients.push(client);
    return client;
  }
  try {
    const alice = await create("Alice");
    const bob = await create("Bob");
    const invitation = await alice.invite(bob.keyPackage);
    await bob.join(invitation);
    const text = "Private greeting 👋 नमस्ते";
    const message = await alice.send(encode(text));
    if (decode(message).includes(text)) throw new Error("Plaintext on wire");
    switch (scenario) {
      case "malformed":
        await mustReject(() => bob.receive(message.slice(0, 3)));
        break;
      case "wrong recipient": {
        const outsider = await create("Charlie");
        await mustReject(() => outsider.join(invitation));
        const friend = await create("Dana");
        await friend.join(await outsider.invite(friend.keyPackage));
        await mustReject(() => outsider.receive(message));
        break;
      }
      case "tamper": {
        const modified = message.slice();
        modified[modified.length - 1] ^= 1;
        await mustReject(() => bob.receive(modified));
        break;
      }
      case "replay":
      case "exchange":
        break;
      default: throw new Error("Unknown scenario");
    }
    if (decode(await bob.receive(message)) !== text) throw new Error("Message mismatch");
    if (scenario === "replay") {
      await mustReject(() => bob.receive(message));
      if (decode(await bob.receive(await alice.send(encode("next")))) !== "next")
        throw new Error("State failed after replay");
    }
    if (decode(await alice.receive(await bob.send(encode("reply")))) !== "reply")
      throw new Error("Reply mismatch");
    return 1;
  } finally {
    clients.forEach(client => client.dispose());
  }
}

Object.assign(window, {
  startStoredPeer,
  startBrowserPeer,
  async runFrapEProbe(scenario: string) {
    if (scenario.startsWith("singleton ")) return singleton(scenario);
    return scenario === "vectors" ? checkVectors() : exchange(scenario);
  },
});
