import { test, expect, type Page } from "@playwright/test";

const origin = "https://localhost:8080";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const code = (page: Page) => page.getByLabel("Verification code");

// Separate exchange from the coordination suite. Never recycle numbers after worker replacement.
let serial = 0;
const number = () => "+1415555" + (1000 + test.info().workerIndex * 100 + serial++);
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

export { origin, button, link, heading, code, number, issue, verify, signIn, create };
