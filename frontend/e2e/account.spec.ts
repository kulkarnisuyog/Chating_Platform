import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

const origin = "https://localhost:8080";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const code = (page: Page) => page.getByLabel("Verification code");

// Separate exchange from the coordination suite. Never recycle numbers after worker replacement.
let serial = 0;
const number = () => "+1415555" + (1000 + test.info().workerIndex * 60 + serial++);
const nextIssue = new Map<string, number>();

async function issue(page: Page, phone: string) {
  await page.getByLabel("Phone number").fill(phone);
  // A second browser signing into the same account must observe the real cooldown.
  const remaining = (nextIssue.get(phone) ?? 0) - Date.now();
  if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
  const response = page.waitForResponse(r => r.url().endsWith("/otp/request"));
  await button(page, "Send code").click();
  const issued = await response;
  expect(issued.status()).toBe(202);
  nextIssue.set(phone, Date.now() + (await issued.json()).resend_after * 1000);
  await expect(code(page)).toBeVisible();
}

async function verify(page: Page) {
  await code(page).fill(await page.locator("output").innerText());
  await button(page, "Sign in").click();
}

async function signIn(page: Page, phone: string) {
  await page.goto(origin + "/login");
  await issue(page, phone);
  await verify(page);
}

async function create(page: Page, phone = number()) {
  await signIn(page, phone);
  await expect(heading(page, "Set up your profile")).toBeVisible();
  await page.getByLabel("Username").fill("member_" + phone.slice(-5));
  await page.getByLabel("Display name").fill("Mira");
  await button(page, "Create profile").click();
  await expect(heading(page, "My profile")).toBeVisible();
  return phone;
}

test("entry, OTP errors and resend, required onboarding, profile edits and logout", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Phone number").fill("123");
  await button(page, "Send code").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("country code");
  const phone = number();
  await issue(page, phone);
  await expect(page.getByRole("button", { name: /Resend in/ })).toBeDisabled();
  const incorrect = (await page.locator("output").innerText()) === "000000" ? "111111" : "000000";
  await code(page).fill(incorrect);
  await button(page, "Sign in").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Incorrect");
  const response = page.waitForResponse(r => r.url().endsWith("/otp/request"));
  await button(page, "Resend code").click();
  expect((await response).status()).toBe(202);
  await expect(code(page)).toHaveValue("");
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  await verify(page);
  await expect(page).toHaveURL(/\/onboarding$/);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await page.goto("/search");
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText(/username is permanent/)).toBeVisible();
  await page.getByLabel("Username").fill("Frap_E");
  await page.getByLabel("Display name").fill("Mira");
  await button(page, "Create profile").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("reserved");
  const name = "Mira_" + phone.slice(-4);
  await page.getByLabel("Username").fill(name);
  await button(page, "Create profile").click();
  await expect(page.getByText("@" + name.toLowerCase())).toBeVisible();
  await expect(page.getByText(phone)).toBeVisible();
  await button(page, "Edit profile").click();
  await expect(page.getByLabel("Username")).toHaveCount(0);
  await page.getByLabel("Display name").fill("\u200d");
  await button(page, "Save changes").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("visible");
  await page.getByLabel("Display name").fill("Mira 👩‍💻");
  await page.getByLabel("Bio").fill("Hello <world>");
  await button(page, "Save changes").click();
  await expect(page.getByText("Changes saved")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Mira 👩‍💻")).toBeVisible();
  await expect(page.getByText("Hello <world>")).toBeVisible();
  await button(page, "Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(phone)).toHaveCount(0);
});

async function seed(request: APIRequestContext, username: string) {
  const phone = number();
  const challenge = await request.post("/api/v1/auth/otp/request", { data: { phone } });
  expect(challenge.status()).toBe(202);
  const { challenge_id, development_otp } = await challenge.json();
  const login = await request.post("/api/v1/auth/otp/verify", {
    data: { phone, challenge_id, code: development_otp }, headers: { Origin: origin, "X-Relay-CSRF": "1" },
  });
  expect(login.status()).toBe(200);
  const saved = await request.patch("/api/v1/users/me", {
    headers: { Authorization: "Bearer " + (await login.json()).access_token },
    data: { username, display_name: "Ari", bio: "Loves pottery" },
  });
  expect(saved.status()).toBe(200);
  return phone;
}

test("search paginates, handles misses and only shows public fields", async ({ page, request }) => {
  await create(page);
  const prefix = "potter_" + test.info().workerIndex + "_";
  let phone = "";
  for (let i = 0; i <= 10; i++) phone = await seed(request, prefix + String(i).padStart(2, "0"));
  await link(page, "Search").click();
  const search = page.getByLabel("Search by username");
  await search.fill("unmatchable_name");
  await expect(page.getByText("No matching profiles.")).toBeVisible();
  await search.fill("@" + prefix.toUpperCase());
  await expect(page.locator("main li")).toHaveCount(10);
  await button(page, "Load more").click();
  await expect(page.locator("main li")).toHaveCount(11);
  await page.getByText("@" + prefix + "10").click();
  await expect(heading(page, "Public profile")).toBeVisible();
  await expect(page.getByText("Loves pottery")).toBeVisible();
  await expect(page.getByText(phone)).toHaveCount(0);
  await page.goto("/users/00000000-0000-0000-0000-000000000000");
  await expect(page.getByText("Profile unavailable.")).toBeVisible();
});

test("device rename, permanent revocation and replacement on a returning login", async ({ page }) => {
  const phone = await create(page);
  const installation = () => page.evaluate(() => localStorage.getItem("relay.installation"));
  const before = await installation();
  await link(page, "Devices").click();
  await expect(page.getByText("This browser")).toBeVisible();
  await button(page, "Rename").click();
  await page.getByLabel("Device name").fill("Studio laptop");
  await button(page, "Save name").click();
  await expect(heading(page, "Studio laptop")).toBeVisible();
  page.once("dialog", d => d.dismiss());
  await button(page, "Revoke device").click();
  await expect(heading(page, "Studio laptop")).toBeVisible();
  page.once("dialog", d => d.accept());
  await button(page, "Revoke device").click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, phone);
  await expect(heading(page, "My profile")).toBeVisible();
  expect(await installation()).not.toBe(before);
  await link(page, "Devices").click();
  await expect(heading(page, "Web browser")).toBeVisible();
  await expect(heading(page, "Studio laptop")).toHaveCount(0);
});

for (const action of ["End session", "End other sessions", "Log out everywhere", "Revoke device"]) {
  test(action + " invalidates a separate browser", async ({ page, browser }) => {
    const phone = await create(page);
    const other = await browser.newPage();
    try {
      await signIn(other, phone);
      await expect(heading(other, "My profile")).toBeVisible();
      const devices = action === "Revoke device";
      await link(page, devices ? "Devices" : "Sessions").click();
      await expect(page.locator("section.access")).toHaveCount(2);
      page.once("dialog", d => d.accept());
      if (devices) {
        await page.locator("section.access").filter({ hasNotText: "This browser" }).getByRole("button", { name: action }).click();
      } else await button(page, action).click();
      if (action === "Log out everywhere") await expect(page).toHaveURL(/\/login$/);
      else await expect(page.locator("section.access")).toHaveCount(1);
      await other.reload();
      await expect(other).toHaveURL(/\/login$/);
      await expect(other.getByText(phone)).toHaveCount(0);
    } finally { await other.close(); }
  });
}

test("IndexedDB access denied prevents authentication and leaves status available", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => { throw new DOMException("Blocked", "SecurityError"); };
  });
  let calls = 0;
  page.on("request", r => { if (r.url().includes("/api/v1/auth/")) calls++; });
  await page.goto("/profile");
  await expect(page.getByText(/Use HTTPS/)).toBeVisible();
  await expect(button(page, "Send code")).toHaveCount(0);
  await link(page, "System status").click();
  await expect(heading(page, "System status")).toBeVisible();
  expect(calls).toBe(0);
});

test("mobile sign-in and account navigation fit a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await create(page);
  for (const name of ["Profile", "Search", "Devices", "Sessions"]) {
    await link(page, name).click();
    await expect(link(page, name)).toHaveAttribute("aria-current", "page");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  page.once("dialog", d => d.accept());
  await button(page, "End current session").click();
  await expect(page).toHaveURL(/\/login$/);
});
