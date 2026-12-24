import { expect, test, type Page } from "@playwright/test";
import { button, create, heading, link, origin } from "./account-helpers";

test("authenticated navigation keeps credentials out of URLs, history state, diagnostics and caches", async ({ page, context }) => {
  const diagnostics: string[] = [];
  const covered = new Set<string>();
  const nonces = new Set<string>();
  const failures = new Set<string>();
  page.on("console", m => diagnostics.push(m.text()));
  page.on("pageerror", e => diagnostics.push(e.message));
  page.on("request", r => {
    diagnostics.push(decodeURI(r.url()));
    if (new URL(r.url()).origin !== origin) failures.add("unexpected origin");
  });
  page.on("response", r => {
    const path = new URL(r.url()).pathname;
    const headers = r.headers();
    if (path.startsWith("/_next/static/")) return;
    if (!headers["cache-control"]?.includes("no-store")) failures.add("cacheable response");
    if (r.fromServiceWorker()) failures.add("worker response");
    if (path.startsWith("/api/")) covered.add(path);
    if (r.request().resourceType() !== "document") return;
    const policy = headers["content-security-policy"] ?? "";
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)?.[1];
    if (!nonce || nonces.has(nonce) || /unsafe-(inline|eval)/i.test(policy)) failures.add("document CSP");
    else nonces.add(nonce);
  });
  const challenge = page.waitForResponse(r => r.url().endsWith("/auth/otp/request"));
  const login = page.waitForResponse(r => r.url().endsWith("/auth/otp/verify"));
  const phone = await create(page);
  const otp = (await (await challenge).json()).development_otp;
  const token = (await (await login).json()).access_token;
  const cookie = async () => (await context.cookies(origin)).find(c => c.name === "__Host-relay_refresh")?.value;
  const first = await cookie();
  await checkStorage(page, "active");
  const invalid: Record<string, string>[] = [
    { Origin: "https://127.0.0.1:8443", "X-Relay-CSRF": "1" }, { Origin: origin },
  ];
  for (const headers of invalid) {
    const refused = await context.request.post("/api/v1/auth/refresh", { headers });
    expect(refused.status()).toBe(403);
    expect(refused.headers()["cache-control"]).toContain("no-store");
    expect((await cookie()) === first).toBe(true);
  }
  const refresh = page.waitForResponse(r => r.url().endsWith("/auth/refresh"));
  await page.reload();
  await expect(page.getByText(phone)).toBeVisible();
  const replacement = await cookie();
  expect(replacement !== first).toBe(true);
  const rotated = (await (await refresh).json()).access_token;
  for (const name of ["Devices", "Sessions", "Profile"]) {
    await link(page, name).click();
    await expect(link(page, name)).toHaveAttribute("aria-current", "page");
    diagnostics.push(await page.evaluate(() => JSON.stringify(history.state)));
  }
  await button(page, "Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await checkStorage(page, "out");
  expect(nonces.size).toBeGreaterThanOrEqual(2);
  expect([...failures]).toEqual([]);
  for (const endpoint of ["auth/otp/request", "auth/otp/verify", "auth/refresh", "users/me", "auth/logout"]) {
    expect(covered.has("/api/v1/" + endpoint), endpoint).toBe(true);
  }
  for (const secret of [phone, otp, token, first, rotated, replacement]) {
    expect(typeof secret === "string" && secret.length > 0).toBe(true);
    expect(diagnostics.some(line => line.includes(secret) || line.includes(encodeURIComponent(secret)))).toBe(false);
  }
});

// Only booleans and counts leave the browser for storage checks. Never attach a
// Playwright storage snapshot, a bearer, a cookie or an OTP to a failure.
async function checkStorage(page: Page, mode: "active" | "out") {
  const checks = await page.evaluate(async expected => {
    const key = "relay.auth.state";
    const state = JSON.parse(localStorage.getItem(key) ?? "{}");
    const databases = await indexedDB.databases();
    const valid = databases.length === 1 && databases[0].name === "keyval-store";
    const record = valid && await new Promise<boolean>((resolve, reject) => {
      const open = indexedDB.open("keyval-store");
      open.onerror = () => reject(new Error("Cannot read coordination database"));
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("keyval");
        const store = tx.objectStore("keyval");
        const read = store.get(key);
        const count = store.count();
        tx.oncomplete = () => resolve(db.objectStoreNames.length === 1 && count.result === 1 &&
          JSON.stringify(read.result) === JSON.stringify(state));
        tx.onabort = () => reject(new Error("Storage read aborted"));
        db.close();
      };
    });
    return {
      metadataOnly: Object.keys(state).sort().join() === "generation,mode" &&
        state.mode === expected && /^[0-9a-f-]{36}$/.test(state.generation),
      installation: /^[0-9a-f-]{36}$/.test(localStorage.getItem("relay.installation") ?? ""),
      local: localStorage.length === 2,
      record,
      sessionEmpty: sessionStorage.length === 0,
      cacheEmpty: (await caches.keys()).length === 0,
      noWorkers: !(await navigator.serviceWorker.getRegistrations()).length &&
        navigator.serviceWorker.controller === null,
      noReadableCookie: document.cookie === "",
    };
  }, mode);
  for (const [name, result] of Object.entries(checks)) expect(result, name).toBe(true);
  const cookies = await page.context().cookies(origin);
  expect(cookies.length).toBe(mode === "active" ? 1 : 0);
  if (mode === "active") {
    const { name, domain, path, secure, httpOnly, sameSite } = cookies[0];
    expect({ name, domain, path, secure, httpOnly, sameSite }).toEqual({
      name: "__Host-relay_refresh", domain: "localhost", path: "/", secure: true, httpOnly: true, sameSite: "Strict",
    });
  }
}

test("stored profile and device markup stays text, including for another account", async ({ page, browser }) => {
  const name = '<b id="frape-probe">FrapeBoundaryCanary</b>';
  const bio = '<a href="javascript:void(0)">FrapeBoundaryCanary</a>';
  const viewer = await browser.newPage();
  let leaked = false;
  const inspect = (text: string) => { if (text.includes("FrapeBoundaryCanary")) leaked = true; };
  for (const tab of [page, viewer]) {
    tab.on("console", message => inspect(message.text()));
    tab.on("pageerror", error => inspect(error.message));
    tab.on("request", request => inspect(request.url()));
  }
  try {
    const phone = await create(page);
    await button(page, "Edit profile").click();
    await page.getByLabel("Display name").fill(name);
    await page.getByLabel("Bio").fill(bio);
    await button(page, "Save changes").click();
    await expect(page.getByText("Changes saved")).toBeVisible();
    await page.reload();
    const inert = async (tab: Page) => {
      await expect(heading(tab, name)).toBeVisible();
      await expect(tab.getByText(bio, { exact: true })).toBeVisible();
      await expect(tab.locator('#frape-probe, a[href^="javascript:"]')).toHaveCount(0);
    };
    await inert(page);
    await link(page, "Devices").click();
    await button(page, "Rename").click();
    await page.getByLabel("Device name").fill(name);
    await button(page, "Save name").click();
    await expect(heading(page, name)).toBeVisible();
    await expect(page.locator("#frape-probe")).toHaveCount(0);

    await create(viewer);
    await link(viewer, "Search").click();
    await viewer.getByLabel("Search by username").fill("member_" + phone.slice(-5));
    await expect(viewer.locator("main li strong")).toHaveText(name);
    await expect(viewer.locator("#frape-probe")).toHaveCount(0);
    await viewer.locator("main li a").click();
    await inert(viewer);
    expect(leaked, "Profile data reached browser diagnostics or a URL").toBe(false);
  } finally {
    await viewer.close();
  }
});

for (const change of ["logout", "switch"]) {
  test("history traversal after cross-tab " + change + " never restores the prior profile", async ({ page, context }) => {
    const first = await create(page);
    await expect(page.getByText(first)).toBeVisible();
    await checkStorage(page, "active");
    // If this document survives in BFCache, observe it at pageshow, before
    // waiting for the router. A later redirect must not mask stale content.
    await page.evaluate(phone => {
      window.addEventListener("pageshow", () => {
        if (document.body.innerText.includes(phone)) Reflect.set(window, "staleProfile", true);
      });
    }, first);
    await page.goto("/status");
    await expect(page.getByText("All systems healthy")).toBeVisible();
    const other = await context.newPage();
    await other.goto("/profile");
    await expect(other.getByText(first)).toBeVisible();
    await button(other, "Log out").click();
    await expect(other).toHaveURL(/\/login$/);
    await checkStorage(other, "out");
    const next = change === "switch" ? await create(other) : undefined;
    await page.bringToFront();
    await page.goBack();
    if (next) await expect(page.getByText(next)).toBeVisible();
    else await expect(page.getByLabel("Phone number")).toBeVisible();
    expect(await page.evaluate(() => !!Reflect.get(window, "staleProfile"))).toBe(false);
    await expect(page.getByText(first)).toHaveCount(0);
    await checkStorage(page, next ? "active" : "out");
    await page.goForward();
    await expect(page.getByText("All systems healthy")).toBeVisible();
    await expect(page.getByText(first)).toHaveCount(0);
  });
}

test("quota failure committing the pending refresh prevents credential dispatch", async ({ page }) => {
  await create(page);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === "relay.auth.state" && value.pending === "refresh") {
        Reflect.set(window, "quotaHit", true);
        throw new DOMException("Storage full", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  let sent = 0;
  page.on("request", r => { if (r.url().includes("/api/v1/")) sent++; });
  await page.goto("/session");
  await expect.poll(() => page.evaluate(() => !!Reflect.get(window, "quotaHit"))).toBe(true);
  await expect(page.getByRole("status")).toContainText(/Storage full|QuotaExceeded|site storage/i);
  await expect(button(page, "Check access")).toHaveCount(0);
  expect(sent).toBe(0);
  await checkStorage(page, "active");
});
