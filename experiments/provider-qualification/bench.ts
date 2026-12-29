// Copied into the existing isolated prototype build stage only.
import { temporaryClient } from "./adapter";
import { Rejected } from "./client";

async function measure() {
  const start = performance.now();
  const a = await temporaryClient("synthetic-a");
  const b = await temporaryClient("synthetic-b");
  try {
    await b.join(await a.invite(b.keyPackage));
    const setup = performance.now() - start;
    const samples: number[] = [];
    let last = new Uint8Array() as Uint8Array;
    for (let n = 0; n < 35; n++) {
      const sender = n % 2 ? a : b;
      const receiver = n % 2 ? b : a;
      const input = new Uint8Array(128).fill(n);
      const t = performance.now();
      last = await sender.send(input);
      const output = await receiver.receive(last);
      const elapsed = performance.now() - t;
      if (output.length !== input.length || !output.every((v, i) => v === input[i]))
        throw Error("Synthetic message mismatch");
      if (n >= 5) samples.push(elapsed);
    }
    let rejected = false;
    try { await a.receive(last); }
    catch (error) { if (!(error instanceof Rejected)) throw error; rejected = true; }
    if (!rejected) throw Error("Replay accepted");
    await b.apply(await a.update());
    const after = await a.receive(await b.send(Uint8Array.of(42)));
    if (after.length !== 1 || after[0] !== 42) throw Error("Update failed");
    samples.sort((x, y) => x - y);
    return { setup, count: samples.length, median: samples[14], p95: samples[28] };
  } finally {
    a.dispose();
    b.dispose();
  }
}

Object.assign(window, { measurement: measure() });
