import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { button, create, heading, link, signIn } from "./account-helpers";

async function currentDevice(page: Page) {
  const response = page.waitForResponse(r => r.url().endsWith("/api/v1/devices") && r.status() === 200);
  await link(page, "Devices").click();
  const devices = await (await response).json();
  const current = devices.filter((device: { current: boolean }) => device.current);
  expect(current).toHaveLength(1);
  expect(current[0].id).toBeTruthy();
  return current[0].id;
}

test("same account keeps its server device ID across logout", async ({ page }) => {
  const phone = await create(page);
  const id = await currentDevice(page);
  await enroll(page);
  const before = await identity(page);
  await button(page, "Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, phone);
  await expect(heading(page, "My profile")).toBeVisible();
  expect(await currentDevice(page)).toBe(id);
  await registered(page);
  expect(await identity(page)).toEqual(before);
});

const path = "**/api/v1/devices/current/identity";
const registered = (page: Page) => expect(page.getByText("Identity registered on this device.")).toBeVisible();

async function enroll(page: Page) {
  await button(page, "Set up identity").click();
  await registered(page);
}

test("registered signing key works after browser process restart", async ({ playwright, browserName }) => {
  const profile = await mkdtemp(join(tmpdir(), "frape-device-"));
  const launch = () => playwright[browserName].launchPersistentContext(profile, { baseURL: "https://localhost:8080" });
  let context = await launch();
  try {
    const first = await context.newPage();
    const phone = await create(first);
    const device = await currentDevice(first);
    await enroll(first);
    const before = await identity(first);
    await button(first, "Log out").click();
    await expect(first).toHaveURL(/\/login$/);
    await context.close();
    context = await launch();
    const second = await context.newPage();
    await signIn(second, phone);
    await expect(heading(second, "My profile")).toBeVisible();
    expect(await currentDevice(second)).toBe(device);
    await registered(second);
    expect(await identity(second)).toEqual(before);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("refresh replay locks the identity and retains its encrypted record", async ({ page, context }) => {
  const phone = await create(page);
  const device = await currentDevice(page);
  await enroll(page);
  const before = await identity(page);
  const spent = (await context.cookies()).find(c => c.name === "__Host-relay_refresh")!;
  await page.reload();
  await registered(page);
  await context.addCookies([spent]);
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  expect(await identity(page)).toEqual(before);
  await signIn(page, phone);
  await expect(heading(page, "My profile")).toBeVisible();
  expect(await currentDevice(page)).toBe(device);
  await registered(page);
  expect(await identity(page)).toEqual(before);
});

test("account switching does not reuse the other account's credential", async ({ page }) => {
  const phone = await create(page);
  await currentDevice(page);
  await enroll(page);
  const before = await identity(page);
  await button(page, "Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await create(page);
  await currentDevice(page);
  await expect(button(page, "Set up identity")).toBeVisible();
  await button(page, "Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, phone);
  await expect(heading(page, "My profile")).toBeVisible();
  await currentDevice(page);
  await registered(page);
  expect(await identity(page)).toEqual(before);
});

test("two enrolling tabs share one registration", async ({ page, context }) => {
  await create(page);
  await currentDevice(page);
  const other = await context.newPage();
  await other.goto("/settings/devices");
  // Both tabs must observe the unregistered state before either can enroll.
  const buttons = [page, other].map(p => button(p, "Set up identity"));
  await Promise.all(buttons.map(b => expect(b).toBeVisible()));
  let posts = 0;
  context.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/identity")) posts++;
  });
  await Promise.all(buttons.map(b => b.click()));
  await Promise.all([page, other].map(registered));
  expect(posts).toBe(1);
});

test("quota failure before reservation never sends a registration challenge", async ({ page }) => {
  await create(page);
  await currentDevice(page);
  let calls = 0;
  page.on("request", r => { if (r.url().endsWith("/identity/challenge")) calls++; });
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(value, key) {
      if (String(key).startsWith("frape.identity.")) throw new DOMException("full", "QuotaExceededError");
      return add.call(this, value, key);
    };
  });
  await button(page, "Set up identity").click();
  await expect(button(page, "Check identity")).toBeVisible();
  expect(await identity(page)).toBeNull();
  expect(calls).toBe(0);
});

// Only return public IDs and storage checks to the test runner.
async function identity(page: Page, change = "") {
  return page.evaluate(async action => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<{ id: string; protected: boolean; status: string } | null>((resolve, reject) => {
        const tx = db.transaction("keyval", "readwrite");
        const store = tx.objectStore("keyval");
        const request = store.openCursor();
        let value = null as { id: string; protected: boolean; status: string } | null;
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (!String(cursor.key).startsWith("frape.identity.")) return cursor.continue();
          const r = cursor.value;
          value = { id: r.identity, status: r.status,
            protected: !r.key.extractable && r.key.algorithm.name === "AES-GCM" && r.sealed.byteLength > 16 };
          if (action === "erase") cursor.delete();
          if (action === "tamper") {
            new Uint8Array(r.sealed)[0] ^= 1;
            cursor.update(r);
          }
        };
        tx.onabort = () => reject(new Error("Record check aborted"));
        tx.oncomplete = () => resolve(value);
      });
    } finally { db.close(); }
  }, change);
}

for (const stage of ["challenge", "response"]) {
  test("registration retains the pending UUID after lost " + stage, async ({ page }) => {
    await create(page);
    await currentDevice(page);
    const pattern = stage === "challenge" ? path + "/challenge" : path;
    await button(page, "Set up identity").waitFor();
    await page.route(pattern, async route => {
      if (route.request().method() !== "POST") return route.continue();
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    });
    await button(page, "Set up identity").click();
    await expect(button(page, "Check identity")).toBeVisible();
    const saved = await identity(page);
    expect(saved).toMatchObject({ protected: true, status: "pending" });
    await page.unroute(pattern);
    await page.reload();
    if (stage === "challenge") await button(page, "Retry registration").click();
    await registered(page);
    expect(await identity(page)).toEqual({ ...saved!, status: "registered" });
  });
}

for (const action of ["erase", "tamper"]) {
  test("identity blocks on " + action, async ({ page }) => {
    await create(page);
    await currentDevice(page);
    await enroll(page);
    await identity(page, action);
    await page.reload();
    await expect(page.getByText(/Identity unavailable or changed/)).toBeVisible();
    await expect(button(page, "Set up identity")).toHaveCount(0);
  });
}

test("interrupted Forget completes on next launch", async ({ page }) => {
  const phone = await create(page);
  const id = await currentDevice(page);
  await enroll(page);
  const url = "**/api/v1/devices/" + id;
  await page.route(url, r => r.abort());
  page.once("dialog", d => d.accept());
  await button(page, "Forget this device").click();
  await expect(page.getByText(/Device removal pending/)).toBeVisible();
  expect(await identity(page)).toBeNull();
  await page.unroute(url);
  const revoked = page.waitForResponse(r => r.url().endsWith("/devices/" + id) && r.status() === 204);
  await page.reload();
  await revoked;
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, phone);
  await expect(heading(page, "My profile")).toBeVisible();
  expect(await currentDevice(page)).not.toBe(id);
  await expect(button(page, "Set up identity")).toBeVisible();
});
