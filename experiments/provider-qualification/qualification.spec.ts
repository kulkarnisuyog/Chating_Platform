import { expect, test } from "@playwright/test";

// Execute in nonce-authorized page scripts. Playwright only reads the results.
// Preserve the real status document, TLS verification and the original policy.
for (const provider of ["ts", "wasm"]) {
  test("qualification " + provider, async ({ page, browserName, browser }) => {
    const origin = "https://localhost:8080";
    const served: string[] = [];
    for (const file of ["bench.js", "openmls.js", "openmls_bg.wasm"]) {
      await page.route(origin + "/lab/" + file, async route => {
        served.push(file);
        await route.fulfill({ path: "lab/" + file,
          contentType: file.endsWith(".wasm") ? "application/wasm" : "application/javascript" });
      });
    }
    await page.route(origin + "/status", async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      const policy = response.headers()["content-security-policy"];
      expect(policy).not.toMatch(/unsafe-eval|unsafe-inline/);
      const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1];
      if (!nonce) throw Error("Missing nonce");
      const probe = provider === "ts"
        ? `<script nonce="${nonce}" src="/lab/bench.js"></script>
           <script nonce="${nonce}">window.measurement.then(
             value => window.labResult = value, () => window.labResult = { error: "exchange" });</script>`
        : `<script type="module" nonce="${nonce}">
             import init from "/lab/openmls.js";
             window.violations = [];
             document.addEventListener("securitypolicyviolation", e => {
               window.violations.push([e.effectiveDirective, e.blockedURI, e.disposition]);
             });
             try {
               const api = await init();
               window.labResult = { generated: api.package_length() > 0 };
             } catch (error) {
               window.labResult = { error: error.name, policy: /policy|CSP|unsafe-eval/i.test(error.message) };
             }
           </script>`;
      const html = await response.text();
      expect(html).toContain("</body>");
      await route.fulfill({ response, body: html.replace("</body>", () => probe + "</body>") });
    });
    await page.goto("/status");
    await page.waitForFunction(() => "labResult" in window);
    const result = await page.evaluate(() => Reflect.get(window, "labResult"));
    console.log(browserName, browser.version(), provider, result, served);
    if (provider === "ts") {
      expect(result.count).toBe(30);
      expect(result.p95).toBeLessThan(100);
    } else {
      expect(served).toContain("openmls_bg.wasm");
      if (result.error) {
        await expect.poll(() => page.evaluate(() => Reflect.get(window, "violations").length)).toBeGreaterThan(0);
        console.log("Policy events", await page.evaluate(() => Reflect.get(window, "violations")));
      }
      // A policy denial really fails qualification. Do not turn it into a pass.
      expect(result.generated).toBe(true);
    }
  });
}
