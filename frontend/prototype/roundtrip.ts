import {
  type ClientState, clientStateDecoder, clientStateEncoder, decode, encode,
} from "ts-mls";

// Inspect backing stores only. Never send field contents to the test runner.
export function buffers(value: unknown, found = new Set<ArrayBufferLike>()) {
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (value instanceof Map) {
    for (const [key, item] of value) {
      buffers(key, found);
      buffers(item, found);
    }
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) buffers(item, found);
  }
  return found;
}

function checkLeaf(state: ClientState, original: boolean) {
  const node = state.ratchetTree[2 * state.privatePath.leafIndex];
  if (!node || !("leaf" in node) ||
      ("groupId" in node.leaf) !== original || ("leafIndex" in node.leaf) !== original)
    throw new Error("Unexpected committer leaf shape");
}

export function roundTrip(state: ClientState, mode: "direct" | "detached", allocations: Uint8Array[]) {
  checkLeaf(state, true);
  const input = encode(clientStateEncoder, state);
  allocations.push(input);
  const decoded = decode(clientStateDecoder, input);
  if (!decoded) throw new Error("State decode failed");
  checkLeaf(decoded, false);
  const shared = buffers(decoded);
  if (shared.size !== 1 || !shared.has(input.buffer))
    throw new Error("Review decoded byte ownership");

  const resumed = mode === "direct" ? decoded : structuredClone(decoded);
  if (mode === "detached") {
    const copied = buffers(resumed);
    if (copied.size !== 1 || copied.has(input.buffer)) throw new Error("Copy still aliases input");
    for (const buffer of copied) allocations.push(new Uint8Array(buffer));
    input.fill(0);
  }
  // Compare against a fresh encoding of the live state even after clearing input.
  const expected = encode(clientStateEncoder, state);
  const actual = encode(clientStateEncoder, resumed);
  try {
    if (actual.length !== expected.length || !actual.every((b, i) => b === expected[i]))
      throw new Error("State encoding changed");
  } finally {
    expected.fill(0);
    actual.fill(0);
  }
  return resumed;
}
