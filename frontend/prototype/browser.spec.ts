import { expect, test, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

async function serveProbe(context: BrowserContext) {
    const origin = "https://127.0.0.1:9182";
    const unexpected: string[] = [];
    await context.route("**/*", route => {
      const url = route.request().url();
      const headers = {
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'",
      };
      if (url === origin + "/") return route.fulfill({
        headers, contentType: "text/html", body: '<script src="/probe.js"></script>',
      });
      if (url === origin + "/probe.js") return route.fulfill({
        headers, contentType: "application/javascript", path: "prototype/probe.js",
      });
      unexpected.push(route.request().resourceType());
      return route.abort();
    });
    return { origin, unexpected };
}

for (const scenario of [
  "vectors", "exchange", "wrong recipient", "malformed", "tamper", "replay",
  "singleton removal", "singleton external resync", "singleton external join",
]) {
  test("ephemeral MLS " + scenario, async ({ context, page }) => {
    const { origin, unexpected } = await serveProbe(context);
    await page.goto(origin);
    const result = await page.evaluate(async name => {
      const probe = window as unknown as { runFrapEProbe: (name: string) => Promise<number> };
      const start = performance.now();
      const count = await probe.runFrapEProbe(name);
      const ms = Math.round(performance.now() - start);
      const databases = indexedDB.databases ? (await indexedDB.databases()).length : 0;
      return { count, ms, stored: localStorage.length + sessionStorage.length + databases };
    }, scenario);
    expect(result.count).toBe(scenario === "vectors" ? 2100 : 1);
    expect(result.stored).toBe(0);
    expect(unexpected).toEqual([]);
    if (scenario === "exchange") console.log("MLS exchange (ms)", result.ms);
  });
}

type Call = (command: string, frame?: string) => Promise<string>;
type Peer = { call: Call; close(): Promise<void> };
declare global {
  interface Window {
    startBrowserPeer(name: string): Promise<Call>;
    invoke: Call;
  }
}

async function browserPeer(context: BrowserContext, origin: string, name: string): Promise<Peer> {
  const tab = await context.newPage();
  await tab.goto(origin);
  await tab.evaluate(async id => {
    window.invoke = await window.startBrowserPeer(id);
  }, name);
  return {
    call: (command, frame) => tab.evaluate(
      ([op, input]) => window.invoke(op, input), [command, frame ?? ""] as const),
    async close() {
      await tab.evaluate(() => window.invoke("dispose"));
      await tab.close();
    },
  };
}

function rustPeer(name: string): Peer {
  const child = spawn("frape-interop", [name], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exit = new Promise<number | null>(resolve => child.once("exit", resolve));
  return {
    async call(command, frame = "") {
      child.stdin.write(command + " " + frame + "\n");
      const line = await lines.next();
      if (line.done) throw new Error("OpenMLS stopped during " + command);
      return line.value;
    },
    async close() {
      child.stdin.end();
      if (await exit !== 0) throw new Error("OpenMLS exited unsuccessfully");
    },
  };
}

async function add(creator: Call, joiner: Call) {
  const [commit, welcome] = (await creator("add", await joiner("package"))).split(" ");
  expect(await joiner("join", welcome)).toBe("ok");
  return commit;
}

async function exchange(from: Call, to: Call) {
  expect(await to("readText", await from("text"))).toBe("ok");
  expect(await to("readBinary", await from("binary"))).toBe("ok");
}

for (const mode of ["direct", "detached"]) {
  for (const timing of ["immediate", "skipped"]) {
    test(`resume after update Commit ${timing} ${mode}`, async ({ context }) => {
      const { origin, unexpected } = await serveProbe(context);
      const browser = await browserPeer(context, origin, "bob");
      const creator = rustPeer("alice");
      const joiner = rustPeer("third");
      const { call: bob } = browser;
      const { call: alice } = creator;
      const { call: third } = joiner;
      try {
        await add(alice, bob);
        expect(await alice("apply", await bob("update"))).toBe("ok");
        if (timing === "immediate") {
          expect(await bob(mode)).toBe("ok");
        } else {
          // Leave both an advanced send ratchet and a skipped receive generation.
          await exchange(bob, alice);
          const skipped = await alice("text");
          const seen = await alice("binary");
          expect(await bob("readBinary", seen)).toBe("ok");
          expect(await bob(mode)).toBe("ok");
          expect(await bob("readText", skipped)).toBe("ok");
          expect(await bob("reject", seen)).toBe("rejected");
        }
        await exchange(bob, alice);
        await exchange(alice, bob);
        expect(await alice("apply", await bob("update"))).toBe("ok");
        await exchange(alice, bob);
        // Exercise both creating an addition and processing a peer's addition.
        if (timing === "immediate") expect(await alice("apply", await add(bob, third))).toBe("ok");
        else expect(await bob("apply", await add(alice, third))).toBe("ok");
        await exchange(bob, third);
        await exchange(third, bob);
        expect(await alice("apply", await bob("remove"))).toBe("ok");
        const frame = await bob("text");
        expect(await third("reject", frame)).toBe("rejected");
        expect(await alice("readText", frame)).toBe("ok");
        await exchange(alice, bob);
        expect(unexpected).toEqual([]);
      } finally {
        await Promise.all([browser.close(), creator.close(), joiner.close()]);
      }
    });
  }
}

for (const creator of ["OpenMLS", "ts-mls"]) {
  test("interop creator " + creator, async ({ context }) => {
    const { origin, unexpected } = await serveProbe(context);
    const peers: Peer[] = [];
    async function create(name: string, rust: boolean) {
      const peer = rust ? rustPeer(name) : await browserPeer(context, origin, name);
      peers.push(peer);
      return peer.call;
    }
    try {
      const rust = creator === "OpenMLS";
      const alice = await create("alice", rust);
      const bob = await create("bob", !rust);
      await add(alice, bob);
      await exchange(alice, bob);
      await exchange(bob, alice);
      // The second group has the same epoch and sender index, but a different ID.
      const other = await create("other", !rust);
      const unrelated = await create("unrelated", rust);
      await add(unrelated, other);
      await exchange(unrelated, other);
      await test.step("wrong group", async () => {
        const frame = await alice("text");
        expect(await other("reject", frame)).toBe("rejected");
        await exchange(unrelated, other);
        expect(await bob("readText", frame)).toBe("ok");
      });
      await test.step("tampered ciphertext", async () => {
        const frame = await alice("text");
        const damaged = frame.slice(0, -2) + (parseInt(frame.slice(-2), 16) ^ 1).toString(16).padStart(2, "0");
        expect(await bob("reject", damaged)).toBe("rejected");
        await exchange(alice, bob);
      });
      await test.step("exact replay", async () => {
        const frame = await alice("binary");
        expect(await bob("readBinary", frame)).toBe("ok");
        expect(await bob("reject", frame)).toBe("rejected");
        await exchange(alice, bob);
      });
      const third = await create("third", !rust);
      await test.step("join at leaf 2 and apply addition", async () => {
        const commit = await add(bob, third);
        expect(await alice("apply", commit)).toBe("ok");
        await exchange(alice, third);
        await exchange(third, alice);
      });
      await test.step("remove leaf 2 and exclude its retained state", async () => {
        // A removed client can withhold the removal Commit and keep all old secrets.
        expect(await bob("apply", await alice("remove"))).toBe("ok");
        const frame = await alice("text");
        expect(await third("reject", frame)).toBe("rejected");
        expect(await bob("readText", frame)).toBe("ok");
        await exchange(bob, alice);
      });
      expect(unexpected).toEqual([]);
    } finally {
      await Promise.all(peers.map(peer => peer.close()));
    }
  });
}
