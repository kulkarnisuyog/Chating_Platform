const { chromium, firefox, webkit } = require("playwright");
const phase = process.argv[2];
const trusted = phase === "trusted";

async function navigate(engine, url, label, allowed, rejection = /ERR_CERT_|SEC_ERROR_|Unacceptable TLS certificate/) {
  // Separate launches prevent an earlier TLS error page interrupting the next navigation.
  const profile = "/home/pwuser/" + engine.name() + "-" + phase;
  const context = await engine.launchPersistentContext(profile, { headless: true });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    let response;
    try {
      response = await page.goto(url, { timeout: 8000 });
    } catch (error) {
      if (allowed || !rejection.test(error.message)) throw error;
      return;
    }
    if (!allowed) throw new Error("Unexpected trust for " + label);
    if (!response.ok() || !(await page.evaluate(async expected =>
      window.isSecureContext && document.body.innerText.trim() === expected &&
      await (await fetch("/test")).text() === expected, label))) throw new Error("Bad HTTPS response");
  } finally {
    await context.close();
  }
}

(async () => {
  for (const engine of [chromium, firefox, webkit]) {
    for (const [i, ca] of ["restricted", "control"].entries()) {
      for (const [j, name] of ["good", "dns", "sub", "ipv4", "ipv6"].entries()) {
        if (!trusted && j) continue;
        // For negative cases localhost always matches. Only the extra SAN differs.
        for (const host of j ? ["localhost"] : ["localhost", "127.0.0.1", "[::1]"]) {
          const url = "https://" + host + ":" + (19440 + i * 10 + j) + "/";
          await navigate(engine, url, ca + "-" + name, trusted && (i === 1 || j === 0));
        }
      }
    }
    if (trusted) {
      await navigate(engine, "https://localhost:19446/", "restricted-hostname", true);
      await navigate(engine, "https://127.0.0.1:19446/", "restricted-hostname-ip", false,
        /ERR_CERT_COMMON_NAME_INVALID|SSL_ERROR_BAD_CERT_DOMAIN|Unacceptable TLS certificate/);
      await navigate(engine, "https://localhost:19445/", "restricted-expired", false,
        /ERR_CERT_DATE_INVALID|SEC_ERROR_EXPIRED_CERTIFICATE|Unacceptable TLS certificate/);
      console.log(engine.name(), "rejected wrong host and expired leaf");
    }
    console.log(engine.name(), phase, "passed");
  }
})();
