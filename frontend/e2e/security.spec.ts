import { expect, test } from "@playwright/test";

const other = "https://127.0.0.1:8443";

test("real application policy denies service workers before installation", async ({ page }) => {
  await page.goto(other + "/control");
  expect(await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register("/worker-proof.js", { scope: "/proof/" });
    return registration.unregister();
  })).toBe(true);

  await page.goto("/login");
  await expect(page.getByLabel("Phone number")).toBeVisible();
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    Reflect.set(window, "workerViolations", violations);
    document.addEventListener("securitypolicyviolation", e => violations.push(e.effectiveDirective));
    try {
      await navigator.serviceWorker.register("/worker-proof.js", { scope: "/proof/" });
      return "allowed";
    } catch (error) {
      // The application's default Trusted Types policy can reject the sink
      // before worker-src runs. A network error or 404 never counts as proof.
      return error instanceof TypeError && error.message === "Only local application chunks are allowed"
        ? "trusted-types" : "rejected";
    }
  });
  expect(result).not.toBe("allowed");
  if (result !== "trusted-types") {
    await expect.poll(() => page.evaluate(() =>
      (Reflect.get(window, "workerViolations") as string[]).some(d =>
        d === "worker-src" || d === "require-trusted-types-for"))).toBe(true);
  }
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});

test("the installed Trusted Types policy only accepts local chunk script URLs", async ({ page, browserName }) => {
  await page.goto("/login");
  await expect(page.getByLabel("Phone number")).toBeVisible();
  const checks = await page.evaluate(() => {
    const tt = Reflect.get(window, "trustedTypes");
    if (!tt) return null;
    const script = document.createElement("script");
    const allowed = "/_next/static/chunks/local_1.js";
    script.src = allowed;
    const blocked = (write: () => void) => {
      try { write(); return false; } catch (error) { return error instanceof TypeError; }
    };
    return {
      local: script.getAttribute("src") === allowed,
      urls: ["https://127.0.0.1:8443/script.js", "/api/example.js", allowed + "?v=1"].every(
        value => blocked(() => { script.src = value; })),
      html: blocked(() => { document.createElement("div").innerHTML = "<b>text</b>"; }),
      code: blocked(() => { script.text = "void 0"; }),
      extraPolicy: blocked(() => tt.createPolicy("unapproved", {})),
    };
  });
  if (browserName === "chromium") expect(checks).not.toBeNull();
  if (checks) expect(checks).toEqual({ local: true, urls: true, html: true, code: true, extraPolicy: true });
});
test("production excludes development CSP permissions and the HMR endpoint", async ({ request }) => {
  for (const path of [
    "/", "/status", "/login", "/onboarding", "/profile", "/search", "/session",
    "/settings/devices", "/settings/sessions", "/users/00000000-0000-4000-8000-000000000001",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const policy = response.headers()["content-security-policy"];
    expect(policy, path).toContain("require-trusted-types-for 'script'");
    expect(policy, path).not.toMatch(/unsafe-(?:eval|inline)/i);
  }
  const response = await request.get("/_next/hmr?id=probe", {
    headers: { Origin: "https://localhost:8080" },
  });
  expect(response.status()).toBe(404);
});

const nonceOf = (policy: string) => {
  const match = policy.match(/script-src 'nonce-([A-Za-z0-9+/]{32})'/);
  if (!match) throw new Error("Missing per-response script nonce");
  return match[1];
};

test("HTTPS application hydrates with fresh nonces and enforced security headers", async ({ page, request }) => {
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", event => {
      document.documentElement.dataset.violation = event.effectiveDirective;
    });
  });
  const seen = new Set<string>();
  for (const path of ["/status", "/status", "/login"]) {
    const readiness = path === "/status" ? page.waitForRequest("**/health/ready") : null;
    const response = await page.goto(path);
    const headers = response!.headers();
    const policy = headers["content-security-policy"];
    expect(policy).not.toMatch(/unsafe-(inline|eval)/);
    expect(headers["cache-control"]).toContain("no-store");
    expect(headers["permissions-policy"]).toContain("camera=()");
    const nonce = nonceOf(policy);
    expect(seen.has(nonce)).toBe(false);
    seen.add(nonce);
    const scripts = await page.locator("script").evaluateAll(nodes => nodes.map(el => el.nonce));
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.every(value => value === nonce)).toBe(true);
    if (readiness) {
      await expect(page.getByText("All systems healthy")).toBeVisible();
      // Chromium can represent a withheld referrer as an empty string.
      expect((await readiness).headers().referer ?? "").toBe("");
    }
    else await expect(page.getByLabel("Phone number")).toBeVisible();
    expect(await page.evaluate(() => window.isSecureContext && !document.documentElement.dataset.violation)).toBe(true);
  }
  for (const path of ["/login", "/health/live", "/api/v1/users/me", "/docs", "/openapi.json"]) {
    const response = await request.get(path);
    const headers = response.headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["cache-control"]).toContain("no-store");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
    if (path === "/docs" || path === "/openapi.json") expect(response.status()).toBe(404);
  }
});

test("the application's real response policy blocks unauthorized browser actions", async ({ page }) => {
  // Use a test document with the exact Nginx response headers and one authorized
  // script. Run the probes in the page, outside privileged automation evaluation.
  const destinations: string[] = [];
  await page.route(other + "/**", async route => {
    destinations.push(route.request().url());
    await route.continue();
  });
  await page.route("**/status", async route => {
    const response = await route.fetch();
    const nonce = nonceOf(response.headers()["content-security-policy"]);
    await route.fulfill({ response, body: `<!doctype html>
      <script nonce="${nonce}">
        window.blocked = [];
        document.addEventListener("securitypolicyviolation", e => blocked.push(e.effectiveDirective));
        window.authorized = true;
      </script>
      <base href="${other}/">
      <script>window.inlineRan = true</script>
      <script nonce="incorrect">window.wrongNonceRan = true</script>
      <script src="${other}/script.js"></script>
      <style>body { --injected: yes }</style>
      <body><button onclick="window.handlerRan = true">Trigger</button>
      <iframe src="${other}/frame"></iframe>
      <img src="${other}/image">
      <form action="${other}/submit"><button>Leave</button></form>
      <script nonce="${nonce}">
        window.addEventListener("load", async () => {
          document.querySelector("button").click();
          try { window.dynamicRan = Function("return true")(); } catch {}
          try { await fetch("${other}/fetch"); window.fetchRan = true; } catch {}
          try {
            const w = new Worker("/probe-worker.js");
            w.onmessage = () => window.workerRan = true;
          } catch {}
          if (window.trustedTypes) {
            try { document.createElement("div").innerHTML = "<b>test</b>"; window.htmlRan = true; } catch {}
            try { document.createElement("script").src = "${other}/script.js"; window.urlRan = true; } catch {}
          }
          document.querySelector("form").requestSubmit();
          window.completeProbe = true;
        });
      </script>` });
  });
  await page.route("**/probe-worker.js", route => route.fulfill({
    contentType: "application/javascript", body: "postMessage(true)",
  }));
  await page.goto("/status");
  await page.waitForFunction(() => Reflect.get(window, "completeProbe"));
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "blocked"))).toEqual(
    expect.arrayContaining(["connect-src", "form-action", "base-uri", "img-src"]));
  const result = await page.evaluate(() => ({
    allowed: Reflect.get(window, "authorized"),
    ran: ["external", "inline", "wrongNonce", "handler", "dynamic", "worker", "fetch", "html", "url"]
      .filter(key => Reflect.get(window, key + "Ran")),
    base: document.baseURI,
    style: getComputedStyle(document.body).getPropertyValue("--injected"),
    blocked: Reflect.get(window, "blocked") as string[],
  }));
  expect(result.allowed).toBe(true);
  expect(result.ran).toEqual([]);
  expect(result.base).toBe(page.url());
  expect(result.style).toBe("");
  expect(result.blocked.some(d => d.startsWith("script-src"))).toBe(true);
  expect(result.blocked.some(d => d.startsWith("style-src"))).toBe(true);
  expect(result.blocked.some(d => ["worker-src", "require-trusted-types-for"].includes(d))).toBe(true);
  expect(destinations).toEqual([]);
});

test("another HTTPS origin is reachable but cannot frame the app or read its API", async ({ page }) => {
  const target = "https://localhost:8080/status";
  // Blocked frames have different URL conventions across engines. Require a
  // successful server response AND a browser refusal specifically due to CSP.
  await Promise.all([
    page.waitForResponse(r => r.url() === target && r.status() === 200),
    page.waitForEvent("requestfailed", r => r.url() === target && r.isNavigationRequest()),
    page.waitForEvent("console", m => m.text().includes("frame-ancestors")),
    page.goto(other + "/parent"),
  ]);
  await expect(page.frameLocator("iframe").first().locator("body")).toHaveText("control");
  expect(await page.evaluate(async () => {
    try {
      await fetch("https://localhost:8080/health/live", { credentials: "include" });
      return "read";
    } catch { return "blocked"; }
  })).toBe("blocked");
  // A no-cors fetch would normally succeed with an opaque response. CORP denies it.
  expect(await page.evaluate(async () => {
    try {
      return (await fetch("https://localhost:8080/health/live", { mode: "no-cors" })).type;
    } catch { return "blocked"; }
  })).toBe("blocked");
});

test("nosniff rejects a mislabeled script and COOP severs the cross-origin opener", async ({ page }) => {
  const served: string[] = [];
  await page.route("**/health/live?mime=*", async route => {
    const response = await route.fetch();
    const script = route.request().url().endsWith("=script");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    served.push(script ? "script" : "plain");
    await route.fulfill({
      response, contentType: script ? "application/javascript" : "text/plain",
      body: script ? "window.controlRan = true" : "window.plainRan = true",
    });
  });
  await page.route("**/status", async route => {
    const response = await route.fetch();
    const nonce = nonceOf(response.headers()["content-security-policy"]);
    await route.fulfill({ response, body: `<!doctype html>
      <script nonce="${nonce}">
        addEventListener("error", e => {
          if (e.target instanceof HTMLScriptElement && e.target.src.endsWith("=plain")) window.mimeBlocked = true;
        }, true);
      </script>
      <body>
      <script nonce="${nonce}" src="/health/live?mime=script"></script>
      <template><script nonce="${nonce}" src="/health/live?mime=plain"></script></template>
      <script nonce="${nonce}">
        // Firefox can reject a speculative load and request it again when parsing resumes.
        // Activate the plain script only after the blocking control has finished.
        document.body.append(document.importNode(document.querySelector("template").content, true));
      </script>
      <a href="${other}/control" rel="opener" target="_blank">Open</a>` });
  });
  await page.goto("/status");
  // Firefox blocks the MIME mismatch before exposing a Playwright response.
  expect(served.sort()).toEqual(["plain", "script"]);
  expect(await page.evaluate(() => Reflect.get(window, "mimeBlocked"))).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, "controlRan"))).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, "plainRan"))).toBeUndefined();
  const opened = page.waitForEvent("popup");
  await page.getByText("Open").click();
  const popup = await opened;
  await expect(popup.locator("body")).toHaveText("control");
  expect(await popup.evaluate(() => window.opener === null)).toBe(true);
});
