import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile, unlink, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, button, link, signIn, origin } from "./account-helpers";
import { rustPeer } from "./rust-peer";

declare global {
  interface Window {
    runCheckpoint(id: string, command: string, frame?: string, fault?: string): Promise<string>;
  }
}

async function install(context: BrowserContext) {
  await context.route(origin + "/coordination.js", r => r.fulfill({
    path: "prototype/coordination.js", contentType: "application/javascript", headers: { "Cache-Control": "no-store" },
  }));
  await context.route(origin + "/status?checkpoint", async route => {
    const response = await route.fetch();
    const policy = response.headers()["content-security-policy"];
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    if (!nonce || response.status() !== 200) throw new Error("Missing HTTPS nonce");
    // Preserve all response headers, including the real production CSP.
    await route.fulfill({ response, body: '<script nonce="' + nonce + '" src="/coordination.js"></script>' });
  });
}

async function launch(page: Page) {
  await page.goto(origin + "/status?checkpoint");
  await page.waitForFunction(() => typeof window.runCheckpoint === "function");
  return page;
}

async function setup(page: Page) {
  const phone = await create(page);
  await link(page, "Devices").click();
  await button(page, "Set up identity").click();
  await expect(page.getByText("Identity registered on this device.")).toBeVisible();
  await install(page.context());
  await launch(page);
  return phone;
}

function call(page: Page, id: string, command: string, input = "", fault = "") {
  return page.evaluate(([s, cmd, frame, stop]) => window.runCheckpoint(s, cmd, frame, stop),
    [id, command, input, fault] as const);
}

async function group(page: Page, alice: ReturnType<typeof rustPeer>) {
  const id = randomUUID();
  const [, welcome] = (await alice.call("add", await call(page, id, "package"))).split(" ");
  expect(await call(page, id, "join", welcome)).toBe("ok");
  return id;
}

async function rejects(result: Promise<string>) {
  await expect(result).rejects.toThrow(/Continuity check failed|Request failed|Quota|Aborted state write|missing key|expired credentials|Session changed|Invalid checkpoint|Sign in|Storage|Failed to fetch|NetworkError|Load failed|Service unavailable/i);
}

async function closeDuring(page: Page, id: string, cmd: string, frame: string, point: string) {
  const finished = call(page, id, cmd, frame, point).then(() => true, () => false);
  await expect(page).toHaveTitle("paused-" + point);
  await page.close();
  expect(await finished).toBe(false);
}

for (const kind of ["readText", "apply", "update"]) {
  for (const point of ["executed", "staged"]) {
    test("checkpoint close " + kind + " page at " + point, async ({ page, context }) => {
      await setup(page);
      const alice = rustPeer("alice"), third = rustPeer("third");
      try {
        const id = await group(page, alice);
        const input = kind === "apply" ? (await alice.call("add", await third.call("package"))).split(" ")[0] :
          kind === "readText" ? await alice.call("text") : "";
        await closeDuring(page, id, kind, input, point);
        const resumed = await launch(await context.newPage());
        const run = (cmd: string, frame = "") => call(resumed, id, cmd, frame);
        expect(await run("stagedCount")).toBe(point === "executed" ? "0" : "1");
        if (point === "executed") {
          await rejects(run("recover"));
          await rejects(run(kind, input));
        } else {
          const recovered = await run("recover");
          if (kind === "update") expect(await alice.call("apply", recovered)).toBe("ok");
          else {
            expect(recovered).toBe("ok");
            expect(await run(kind, input)).toBe("duplicate");
          }
          expect(await run("recover")).toBe("ready");
        }
        expect(await run("count")).toBe("1");
        if (point === "staged") {
          expect(await alice.call("readText", await run("text"))).toBe("ok");
          expect(await run("readText", await alice.call("text"))).toBe("ok");
          expect(await run("audit")).toBe(kind === "update" ? "4/4/group-info=1" : "2/4");
        }
      } finally { await Promise.all([alice.close(), third.close()]); }
    });
  }
}

for (const action of ["reserve", "authorize", "finalize"]) {
  test("checkpoint loses " + action + " response after server commit", async ({ page }) => {
    await setup(page);
    const alice = rustPeer("alice");
    try {
      const id = await group(page, alice);
      let committed = false;
      await page.route("**/state-checkpoints/*/" + action, async r => {
        committed = (await r.fetch()).status() === 200;
        await r.abort();
      }, { times: 1 });
      await rejects(call(page, id, "text"));
      expect(committed).toBe(true);
      await page.reload();
      if (action === "reserve") {
        expect(await call(page, id, "recover")).toBe("ready");
        expect(await call(page, id, "count")).toBe("0");
        expect(await alice.call("readText", await call(page, id, "text"))).toBe("ok");
      } else if (action === "authorize") {
        await rejects(call(page, id, "recover"));
        await rejects(call(page, id, "text"));
        expect(await call(page, id, "count")).toBe("0");
      } else {
        expect(await alice.call("readText", await call(page, id, "recover"))).toBe("ok");
        expect(await call(page, id, "count")).toBe("1");
        expect(await call(page, id, "audit")).toBe("2/2");
      }
    } finally { await alice.close(); }
  });
}

async function storage(page: Page, id: string, change: "save" | "restore" | "evict" | "damage" | "race") {
  await page.evaluate(async ({ id, change }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("frape-checkpoint-" + id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new Error("Cannot open test store"));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("vault", "readwrite");
        const store = tx.objectStore("vault");
        const get = store.get(change === "restore" ? "snapshot" : "journal");
        get.onsuccess = () => {
          if (change === "evict") return store.clear();
          const record = get.result;
          if (change === "damage") new Uint8Array(record.box.ciphertext)[0] ^= 1;
          if (change === "race") record.tag = crypto.randomUUID();
          store.put(record, change === "save" ? "snapshot" : "journal");
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(new Error("Fault fixture failed"));
      });
    } finally { db.close(); }
  }, { id, change });
}

for (const fault of ["quota", "abort", "evict", "restore", "damage", "race"] as const) {
  test("checkpoint local fault " + fault, async ({ page }) => {
    await setup(page);
    const alice = rustPeer("alice");
    try {
      const id = await group(page, alice);
      const send = () => call(page, id, "text");
      if (fault === "restore") {
        await storage(page, id, "save");
        expect(await alice.call("readText", await send())).toBe("ok");
        await storage(page, id, "restore");
      } else if (fault === "quota" || fault === "abort") {
        await rejects(call(page, id, "text", "", fault));
        expect(await call(page, id, "stagedCount")).toBe("0");
      } else if (fault === "race") {
        const failed = rejects(call(page, id, "text", "", "before"));
        await expect(page).toHaveTitle("paused-before");
        await storage(page, id, "race");
        await page.evaluate(() => { window.dispatchEvent(new Event("resume-transition")); });
        await failed;
        expect(await call(page, id, "count")).toBe("0");
        return;
      } else await storage(page, id, fault);
      await page.reload();
      await rejects(call(page, id, "recover"));
      await rejects(send());
      expect(await call(page, id, "count")).toBe(["evict", "damage"].includes(fault) ? "0" : "1");
    } finally { await alice.close(); }
  });
}

for (const fault of ["offline", "gap", "rewind"]) {
  test("checkpoint authority " + fault, async ({ page }) => {
    await setup(page);
    const alice = rustPeer("alice");
    try {
      const id = await group(page, alice);
      expect(await alice.call("readText", await call(page, id, "text"))).toBe("ok");
      const marker = "/faults/" + fault;
      await writeFile(marker, id, { flag: "wx" });
      try { await expect(call(page, id, "text")).rejects.toThrow(/Service unavailable/); }
      finally { await unlink(marker); }
      if (fault === "offline") expect(await call(page, id, "check")).toBe("ready");
      else await rejects(call(page, id, "recover"));
      expect(await call(page, id, "count")).toBe("1");
    } finally { await alice.close(); }
  });
}

for (const action of ["logout", "revoke"]) {
  test("checkpoint locks during " + action, async ({ page, context }) => {
    const phone = await setup(page);
    const alice = rustPeer("alice");
    try {
      const id = await group(page, alice);
      const other = await launch(await context.newPage());
      const result = rejects(call(page, id, "text", "", "armed"));
      await expect(page).toHaveTitle("paused-armed");
      expect(await call(other, id, action)).toBe("ok");
      await page.evaluate(() => { window.dispatchEvent(new Event("resume-transition")); });
      await result;
      expect(await call(page, id, "count")).toBe("0");
      await signIn(page, phone);
      await expect(page).toHaveURL(/\/profile$/);
      if (action === "revoke") {
        await link(page, "Devices").click();
        await button(page, "Set up identity").click();
        await expect(page.getByText("Identity registered on this device.")).toBeVisible();
      }
      await launch(page);
      await rejects(call(page, id, "recover"));
    } finally { await alice.close(); }
  });
}

test("checkpoint invalid incoming ciphertext quarantines the lineage", async ({ page }) => {
  await setup(page);
  const alice = rustPeer("alice");
  try {
    const id = await group(page, alice);
    expect(await call(page, id, "readText", "00")).toBe("malformed");
    const frame = await alice.call("text");
    const damaged = frame.slice(0, -2) + (parseInt(frame.slice(-2), 16) ^ 1).toString(16).padStart(2, "0");
    expect(await call(page, id, "readText", damaged)).toBe("rejected");
    await rejects(call(page, id, "readText", frame));
    expect(await call(page, id, "count")).toBe("1");
  } finally { await alice.close(); }
});

for (const variant of ["rollback", "competing"]) {
  test("checkpoint process restart and cloned profile " + variant, async ({ playwright, browserName }) => {
    const directory = await mkdtemp(join(tmpdir(), "frape-state-"));
    const start = async (profile: string) => playwright[browserName].launchPersistentContext(join(directory, profile),
      { baseURL: origin });
    const alice = rustPeer("alice");
    let main = await start("main");
    let clone: BrowserContext | undefined;
    try {
      const original = await main.newPage();
      const phone = await setup(original);
      const id = await group(original, alice);
      expect(await alice.call("readText", await call(original, id, "text"))).toBe("ok");
      // Clone only a closed, signed-out profile. Neither profile receives another tab's token.
      expect(await call(original, id, "logout")).toBe("ok");
      await main.close();
      await cp(join(directory, "main"), join(directory, "copy"), { recursive: true });
      async function resume(ctx: BrowserContext) {
        const tab = await ctx.newPage();
        await signIn(tab, phone);
        await expect(tab).toHaveURL(/\/profile$/);
        await install(ctx);
        await launch(tab);
        return tab;
      }
      main = await start("main");
      const live = await resume(main);
      expect(await call(live, id, "check")).toBe("ready");
      if (variant === "rollback") {
        expect(await call(live, id, "readText", await alice.call("text"))).toBe("ok");
        expect(await alice.call("apply", await call(live, id, "update"))).toBe("ok");
        expect(await alice.call("readText", await call(live, id, "text"))).toBe("ok");
        expect(await call(live, id, "audit")).toBe("6/5/group-info=1");
      }
      const suspended = variant === "competing" ? rejects(call(live, id, "text", "", "armed")) : null;
      if (suspended) await expect(live).toHaveTitle("paused-armed");
      clone = await start("copy");
      const stale = await resume(clone);
      await rejects(call(stale, id, "recover"));
      await rejects(call(stale, id, "text"));
      expect(await call(stale, id, "count")).toBe("1");
      if (suspended) {
        await live.evaluate(() => { window.dispatchEvent(new Event("resume-transition")); });
        await suspended;
        expect(await call(live, id, "count")).toBe("1");
      }
    } finally {
      await clone?.close();
      await main.close();
      await alice.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test("checkpoint session expires with a staged successor", async ({ page }) => {
  const phone = await setup(page);
  const alice = rustPeer("alice");
  try {
    const id = await group(page, alice);
    const failed = rejects(call(page, id, "text", "", "staged"));
    await expect(page).toHaveTitle("paused-staged");
    await writeFile("/faults/expire", id, { flag: "wx" });
    try {
      await page.evaluate(() => { window.dispatchEvent(new Event("resume-transition")); });
      await failed;
    } finally { await unlink("/faults/expire"); }
    await signIn(page, phone);
    await expect(page).toHaveURL(/\/profile$/);
    await launch(page);
    expect(await alice.call("readText", await call(page, id, "recover"))).toBe("ok");
    expect(await call(page, id, "count")).toBe("1");
    expect(await call(page, id, "audit")).toBe("2/2");
  } finally { await alice.close(); }
});

test("checkpoint lost delivery acknowledgement returns only identical ciphertext", async ({ page }) => {
  await setup(page);
  const alice = rustPeer("alice");
  try {
    const id = await group(page, alice);
    const receipt = page.waitForResponse(r => r.url().endsWith("/" + id + "/finalize"));
    const frame = await call(page, id, "text");
    const { operation } = (await (await receipt).json()).receipt;
    expect(await alice.call("readText", frame)).toBe("ok");
    await page.reload();
    await rejects(call(page, id, "redeliver", randomUUID()));
    const retry = await call(page, id, "redeliver", operation);
    expect(retry === frame).toBe(true);
    expect(await alice.call("reject", retry)).toBe("rejected");
    expect(await call(page, id, "count")).toBe("1");
    expect(await call(page, id, "audit")).toBe("2/2");
  } finally { await alice.close(); }
});

test("checkpoint send waits behind a staged incoming Commit", async ({ page, context }) => {
  await setup(page);
  const alice = rustPeer("alice"), third = rustPeer("third");
  try {
    const id = await group(page, alice);
    const other = await launch(await context.newPage());
    const [commit, welcome] = (await alice.call("add", await third.call("package"))).split(" ");
    expect(await third.call("join", welcome)).toBe("ok");
    const applying = call(page, id, "apply", commit, "staged");
    await expect(page).toHaveTitle("paused-staged");
    const queued = call(other, id, "text");
    await other.waitForFunction(async state =>
      (await navigator.locks.query()).pending?.some(lock => lock.name?.endsWith("/" + state)), id);
    await page.evaluate(() => { window.dispatchEvent(new Event("resume-transition")); });
    expect(await applying).toBe("ok");
    expect(await third.call("readText", await queued)).toBe("ok");
    expect(await call(page, id, "count")).toBe("2");
  } finally { await Promise.all([alice.close(), third.close()]); }
});

test("checkpoint concurrent send, receive, duplicate, mixed, and ordered Commits", async ({ page, context }) => {
  await setup(page);
  const alice = rustPeer("alice"), third = rustPeer("third");
  try {
    const id = await group(page, alice);
    const other = await launch(await context.newPage());
    const a = (op: string, f = "") => call(page, id, op, f);
    const b = (op: string, f = "") => call(other, id, op, f);
    const frames = await Promise.all([a("text"), b("text")]);
    for (const frame of frames) expect(await alice.call("readText", frame)).toBe("ok");
    const first = await alice.call("text"), second = await alice.call("text");
    expect((await Promise.all([a("readText", second), b("readText", second)])).sort()).toEqual(["duplicate", "ok"]);
    const [received, outgoing] = await Promise.all([b("readText", first), a("text")]);
    expect(received).toBe("ok");
    expect(await alice.call("readText", outgoing)).toBe("ok");
    expect(await alice.call("apply", await b("update"))).toBe("ok");
    const [commit, welcome] = (await alice.call("add", await third.call("package"))).split(" ");
    expect(await third.call("join", welcome)).toBe("ok");
    expect((await Promise.all([a("apply", commit), b("apply", commit)])).sort()).toEqual(["duplicate", "ok"]);
    expect(await b("readText", await third.call("text"))).toBe("ok");
    expect(await a("count")).toBe("8");
    expect(await a("audit")).toBe("8/9/group-info=1");
  } finally { await Promise.all([alice.close(), third.close()]); }
});

for (const point of ["before", "marked", "reserved", "armed", "executed", "staged", "finalized", "activated", "released"]) {
  test("checkpoint close sending page at " + point, async ({ page, context }) => {
    await setup(page);
    const alice = rustPeer("alice");
    try {
      const id = await group(page, alice);
      await closeDuring(page, id, "text", "", point);
      const resumed = await launch(await context.newPage());
      const run = (op: string) => call(resumed, id, op);
      if (["armed", "executed"].includes(point)) {
        await rejects(run("recover"));
        await rejects(run("text"));
        expect(await run("count")).toBe(point === "armed" ? "0" : "1");
        expect(await run("audit")).toBe(point === "armed" ? "0/1" : "2/1");
        return;
      }
      const saved = await run("recover");
      if (["staged", "finalized", "activated"].includes(point))
        expect(await alice.call("readText", saved)).toBe("ok");
      else expect(saved).toBe("ready");
      expect(await run("recover")).toBe("ready");
      expect(await alice.call("readText", await run("text"))).toBe("ok");
      const early = ["before", "marked", "reserved"].includes(point);
      expect(await run("count")).toBe(early ? "1" : "2");
      expect(await run("audit")).toBe(early ? "2/2" : "4/3");
    } finally { await alice.close(); }
  });
}
