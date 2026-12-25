import { temporaryClient } from "./adapter";
import { Rejected } from "./client";

// The test bridge exchanges hex-encoded MLS frames and fixed status strings only.
export const hex = (data: Uint8Array) => Array.from(data, n => n.toString(16).padStart(2, "0")).join("");
export const payload = new TextEncoder().encode("Frap-E 👋 नमस्ते");

export async function startBrowserPeer(identity: string) {
  const peer = await temporaryClient(identity);
  return async (command: string, frame = "") => {
    if (!/^(?:[a-f0-9]{2})*$/.test(frame)) throw new Error("Invalid test frame");
    const bytes = Uint8Array.from(frame.match(/../g) ?? [], pair => parseInt(pair, 16));
    switch (command) {
      case "package": return hex(peer.keyPackage);
      case "add": {
        const {commit, welcome} = await peer.add(bytes);
        return hex(commit) + " " + hex(welcome);
      }
      case "join": await peer.join(bytes); break;
      case "apply": await peer.apply(bytes); break;
      case "update": return hex(await peer.update());
      case "direct":
      case "detached": peer.resume(command); break;
      case "remove": return hex(await peer.remove(2));
      case "text": return hex(await peer.send(payload));
      case "binary": return hex(await peer.send(Uint8Array.of(0, 255, 128, 0, 42)));
      case "readText":
      case "readBinary": {
        const expected = command === "readText" ? payload : Uint8Array.of(0, 255, 128, 0, 42);
        if (hex(await peer.receive(bytes)) !== hex(expected)) throw new Error("Payload mismatch");
        break;
      }
      case "reject":
        try {
          await peer.receive(bytes);
        } catch (error) {
          if (error instanceof Rejected) return "rejected";
          throw error;
        }
        throw new Error("Invalid message accepted");
      case "dispose": peer.dispose(); break;
      default: throw new Error("Unknown test command");
    }
    return "ok";
  };
}
