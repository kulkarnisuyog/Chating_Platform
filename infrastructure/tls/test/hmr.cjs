const fs = require("node:fs");
const { chromium, firefox, webkit, expect } = require("@playwright/test");

const origin = "https://localhost:8080";
const source = "/probe-src/features/status/Status.tsx";

async function proof() {
  // Mutate only the isolated Linux tmpfs, never the developer's checkout.
  expect(fs.statfsSync(source).type).toBe(0x01021994);
  const original = fs.readFileSync(source, "utf8");
  const edited = original.replace(">System status</h1>", ">Reload marker</h1>");
  expect(edited !== original).toBe(true);
  const browsers = [];
  const clients = [];
  try {
    for (const engine of [chromium, firefox, webkit]) {
      const browser = await engine.launch();
      browsers.push(browser);
      const page = await browser.newPage();
      const name = engine.name();
      let frames = 0;
      page.on("websocket", socket => {
        if (socket.url().split("?")[0] === "wss://localhost:8080/_next/hmr") {
          socket.on("framereceived", () => frames++);
        }
      });
      const errors = [];
      page.on("pageerror", e => errors.push(e.name));
      await page.addInitScript(() => {
        window.violations = [];
        document.addEventListener("securitypolicyviolation", e => {
          window.violations.push(e.effectiveDirective);
        });
      });
      await page.goto(origin + "/status");
      await expect(page.getByText("All systems healthy")).toBeVisible({ timeout: 15000 });
      await expect(page.locator("h1")).toHaveText("System status");
      await page.evaluate(() => { window.beforeEdit = true; });
      const check = async () => {
        expect(errors, name).toEqual([]);
        expect(await page.evaluate(() => window.violations), name).toEqual([]);
      };
      await check();
      await expect.poll(() => frames, { message: name, timeout: 10000 }).toBeGreaterThan(0);
      clients.push({ name, page, check, received: () => frames, initial: frames });
    }
    fs.writeFileSync(source, edited);
    for (const { name, page, check, received, initial } of clients) {
      await expect(page.locator("h1")).toHaveText("Reload marker", { timeout: 15000 });
      expect(await page.evaluate(() => window.beforeEdit), name).toBe(true);
      expect(received()).toBeGreaterThan(initial);
      await check();
      console.log(name, "updated System status to Reload marker over WSS without navigation");
    }
    const response = await clients[0].page.request.get(origin + "/_next/hmr", {
      headers: { Origin: "https://unrelated.invalid" },
    });
    expect(response.status()).toBe(403);
  } finally {
    fs.writeFileSync(source, original);
    await Promise.all(browsers.map(browser => browser.close()));
  }
}

proof().catch(error => { console.error(error); process.exitCode = 1; });
