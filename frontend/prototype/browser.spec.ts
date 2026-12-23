import { expect, test } from "@playwright/test";

for (const scenario of ["vectors", "exchange", "wrong recipient", "malformed", "tamper", "replay"]) {
  test("ephemeral MLS " + scenario, async ({ context, page }) => {
    const origin = "http://127.0.0.1:9182";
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
