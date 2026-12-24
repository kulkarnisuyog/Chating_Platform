import { test, expect, type Page } from "@playwright/test";

const refresh = "**/auth/refresh";
const key = "relay.auth.state";
const state = (page: Page) => page.evaluate(k => JSON.parse(localStorage.getItem(k) || "{}"), key);
const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const signed = (page: Page) => expect(page.getByText("Signed in", { exact: true })).toBeVisible();
const rotate = (page: Page) => click(page, "Refresh session");

let sequence = 0;
async function prepare(page: Page) {
  // Workers restart after failures but Redis retains its phone cooldowns.
  // workerIndex is unique across projects, repeats and replacement processes.
  const phone = "+1202555" + (4000 + sequence++ * 250 + test.info().workerIndex);
  const issued = page.waitForResponse(r => r.url().endsWith("/auth/otp/request"));
  await page.getByLabel("International phone number").fill(phone);
  await click(page, "Request code");
  expect((await issued).status()).toBe(202);
  await page.getByLabel("Verification code").fill(await page.locator("output").innerText());
}

async function login(page: Page) {
  await page.goto("/session");
  await expect.poll(async () => (await state(page)).mode).toBe("out");
  await prepare(page);
  await click(page, "Sign in");
  await signed(page);
}

async function second(page: Page) {
  const other = await page.context().newPage();
  await other.goto("/session");
  await signed(other);
  return other;
}

async function hold(page: Page) {
  await page.evaluate(async () => {
    await new Promise<void>(ready => {
      void navigator.locks.request("relay-auth", () => new Promise<void>(release => {
        window.addEventListener("unlock", () => release(), { once: true });
        ready();
      }));
    });
  });
}

const release = (page: Page) => page.evaluate(() => { dispatchEvent(new Event("unlock")); });
const queued = (page: Page, count: number) => expect.poll(() => page.evaluate(async () =>
  (await navigator.locks.query()).pending?.filter(l => l.name === "relay-auth").length)).toBe(count);

test("two tabs serialize through response settlement and keep both grants usable", async ({ page }) => {
  await page.context().addInitScript(() => {
    BroadcastChannel.prototype.postMessage = () => { sessionStorage.setItem("broadcast", "unexpected"); };
  });
  await login(page);
  const b = await second(page);
  const context = page.context();
  let requests = 0;
  let resume!: () => void;
  const wait = new Promise<void>(r => { resume = r; });
  await context.route(refresh, async route => {
    requests++;
    if (requests === 1) await wait;
    await route.continue();
  });
  await rotate(page);
  await expect.poll(() => requests).toBe(1);
  await rotate(b);
  await queued(b, 1);
  expect(requests).toBe(1);
  resume();
  await expect.poll(() => requests).toBe(2);
  for (const tab of [page, b]) {
    await click(tab, "Check access");
    await expect(tab.getByText("Session verified")).toBeVisible();
  }
  expect(requests).toBe(2);
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(["relay.auth.state", "relay.installation"]);
  expect(Object.keys(await state(page)).sort()).toEqual(["generation", "mode"]);
  for (const tab of [page, b]) {
    expect(await tab.evaluate(() => !document.cookie.includes("refresh") && sessionStorage.length === 0)).toBe(true);
  }
});

test("a resumed tab notices logout even when it missed storage events", async ({ page }) => {
  await login(page);
  await page.context().addInitScript(() => {
    window.addEventListener("storage", e => e.stopImmediatePropagation(), true);
  });
  const b = await second(page);
  await click(page, "Log out");
  await expect(page.getByText("Signed out")).toBeVisible();
  await b.evaluate(() => { dispatchEvent(new Event("pageshow")); });
  await expect(b.getByText("Signed out")).toBeVisible();
  await expect(b.getByText("Check access")).toHaveCount(0);
});

test("interrupted logout never claims successful revocation", async ({ page }) => {
  await login(page);
  await page.route("**/auth/logout", route => route.abort());
  await click(page, "Log out");
  await expect(page.getByText(/Logout unconfirmed/)).toBeVisible();
  expect((await state(page)).mode).toBe("required");
});

test("offline skips refresh and preserves the session", async ({ page, context }) => {
  await login(page);
  const prior = await state(page);
  let calls = 0;
  context.on("request", r => { if (r.url().endsWith("/refresh")) calls++; });
  await context.setOffline(true);
  await rotate(page);
  await expect(page.getByText(/Offline/)).toBeVisible();
  expect(await state(page)).toEqual(prior);
  await context.setOffline(false);
  await click(page, "Check access");
  await expect(page.getByText("Session verified")).toBeVisible();
  expect(calls).toBe(0);
});

test("replaying a spent cookie invalidates the replacement", async ({ page, context }) => {
  await login(page);
  const original = (await context.cookies()).find(c => c.name === "__Host-relay_refresh")!;
  expect(original.httpOnly && original.secure && original.sameSite === "Strict").toBe(true);
  const next = page.waitForResponse(r => r.url().endsWith("/refresh"));
  await rotate(page);
  await next;
  await click(page, "Check access");
  await expect(page.getByText("Session verified")).toBeVisible();
  const current = (await context.cookies()).find(c => c.name === "__Host-relay_refresh")!;
  expect(current.value !== original.value).toBe(true);
  for (const cookie of [original, current]) {
    await context.addCookies([cookie]);
    const status = await page.evaluate(async () => (await fetch("/api/v1/auth/refresh", {
      method: "POST", headers: { "X-Relay-CSRF": "1" },
    })).status);
    expect(status).toBe(401);
  }
});

for (const status of [429, 503]) {
  test("confirmed pre-rotation refusal " + status + " allows explicit retry", async ({ page }) => {
    await login(page);
    const prior = await state(page);
    await page.route(refresh, r => r.fulfill({ status, headers: {
      "X-Auth-Outcome": "unchanged", "Retry-After": "1",
    } }), { times: 1 });
    await rotate(page);
    await expect(page.getByText(/Wait 1 seconds/)).toBeVisible();
    expect(await state(page)).toEqual(prior);
    await rotate(page);
    await signed(page);
  });
}

test("unmarked 503 after real rotation blocks all tabs until fresh login", async ({ page }) => {
  await login(page);
  const other = await second(page);
  let count = 0;
  await page.context().route(refresh, async r => {
    count++;
    await r.fetch();
    await r.fulfill({ status: 503 });
  });
  await rotate(page);
  await expect(page.getByText(/Response lost/)).toBeVisible();
  await expect(other.getByText("Sign in again.")).toBeVisible();
  await other.reload();
  await expect(other.getByText("Sign in again.")).toBeVisible();
  expect(count).toBe(1);
});

test("closed tab leaves a marker, explicit login replaces it and restores safely", async ({ page, context }) => {
  await login(page);
  await page.route(refresh, () => {});
  await rotate(page);
  await expect.poll(async () => (await state(page)).pending).toBe("refresh");
  const b = await context.newPage();
  await page.close();
  let rotations = 0;
  b.on("request", r => { if (r.url().endsWith("/refresh")) rotations++; });
  await b.goto("/session");
  await expect.poll(async () => (await state(b)).mode).toBe("required");
  expect(rotations).toBe(0);
  await prepare(b);
  // Abandon a real operation between entering the OTP and submitting it.
  const c = await context.newPage();
  await c.goto("/session");
  await prepare(c);
  await c.route("**/auth/otp/verify", () => {});
  await click(c, "Sign in");
  await expect.poll(async () => (await state(c)).pending).toBe("otp/verify");
  await c.close();
  await expect.poll(async () => (await state(b)).pending).toBe("otp/verify");
  await click(b, "Sign in");
  await signed(b);
  expect((await state(b)).pending).toBeUndefined();
  await b.reload();
  await signed(b);
  expect(rotations).toBe(1);
});

for (const action of ["Log out", "Log out everywhere", "Sign in"]) {
  test(action + " cancels an old queued refresh", async ({ page, context }) => {
    if (action === "Sign in") {
      await page.goto("/session");
      await expect.poll(async () => (await state(page)).mode).toBe("out");
      await prepare(page);
    } else await login(page);
    const b = await context.newPage();
    if (action === "Sign in") {
      await b.goto("/session");
      await expect(b.getByText("Signed out")).toBeVisible();
    } else {
      await b.goto("/session");
      await signed(b);
    }
    let calls = 0;
    context.on("request", r => { if (r.url().endsWith("/refresh")) calls++; });
    await hold(page);
    page.on("dialog", dialog => dialog.accept());
    await click(page, action);
    await queued(page, 1);
    await click(b, action === "Sign in" ? "Restore session" : "Refresh session");
    await queued(page, 2);
    await release(page);
    await queued(page, 0);
    await expect.poll(async () => (await state(page)).mode).toBe(action === "Sign in" ? "active" : "out");
    expect(calls).toBe(0);
  });
}

test("waiting timeout sends nothing and retains credentials", async ({ page }) => {
  await login(page);
  const prior = await state(page);
  let calls = 0;
  page.on("request", r => { if (r.url().endsWith("/refresh")) calls++; });
  await hold(page);
  await rotate(page);
  await expect(page.getByText(/Another tab/)).toBeVisible({ timeout: 20000 });
  await release(page);
  expect(calls).toBe(0);
  expect(await state(page)).toEqual(prior);
});

test("dispatch timeout cancels waiting refreshes", async ({ page, context }) => {
  await login(page);
  const b = await second(page);
  let count = 0;
  await context.route(refresh, () => { count++; });
  await rotate(page);
  await expect.poll(() => count).toBe(1);
  await rotate(b);
  await expect(page.getByText(/Response lost/)).toBeVisible({ timeout: 15000 });
  await queued(b, 0);
  expect((await state(page)).mode).toBe("required");
  expect(count).toBe(1);
});

for (const condition of ["locks", "storage", "indexedDB", "http"]) {
  test("unsupported context fails closed: " + condition, async ({ page }) => {
    if (condition === "locks") await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
    if (condition === "indexedDB") await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
    if (condition === "storage") await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error(); } }));
    let sent = 0;
    page.on("request", r => { if (r.url().includes("/api/v1/auth/")) sent++; });
    await page.goto(condition === "http" ? "http://gateway:8081/session" : "/session");
    await expect(page.getByText(/Use HTTPS/)).toBeVisible();
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(sent).toBe(0);
  });
}
