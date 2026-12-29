import { basename } from "node:path";
import type { Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import { publicTitles } from "./ci-titles";

const specs = new Set(["account", "boundaries", "checkpoint", "identity", "security", "session"]
  .map(name => name + ".spec.ts"));

function failedAssertion(steps: TestStep[]): boolean {
  return steps.some(step => (step.category === "expect" && step.error) || failedAssertion(step.steps));
}

// Never forward error text, steps, attachments or test stdout. Keep Playwright's exit status.
export default class CiReporter implements Reporter {
  private passed = 0;
  private skipped = 0;
  private failed = 0;

  printsToStdio() { return true; }

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === "skipped") { this.skipped++; return; }
    if (result.status === test.expectedStatus) { this.passed++; return; }
    this.failed++;
    const project = test.parent.project()?.name ?? "";
    const browser = ["chromium", "firefox", "webkit"].includes(project) ? project : "unknown";
    const { file, line, column } = test.location;
    const spec = basename(file);
    // Docker copies the prototype spec under a different name.
    const source = spec === "mls.spec.ts" ? "frontend/prototype/browser.spec.ts"
      : specs.has(spec) ? "frontend/e2e/" + spec : undefined;
    const location = source ? ` file=${source},line=${line},col=${column}` : "";
    const title = publicTitles.has(test.title) && /^[\w ,.:()'-]+$/.test(test.title)
      ? test.title : "unlisted test";
    const category = result.status === "timedOut" ? "timeout"
      : result.status === "interrupted" ? "interrupted"
      : result.status === "passed" ? "unexpected pass"
      : failedAssertion(result.steps) ? "assertion" : "execution";
    console.log(`::error${location}::[${browser}] ${title} | ${category} | ${result.duration} ms`);
  }

  onEnd() {
    console.log(`Browser tests: ${this.passed} passed, ${this.failed} failed, ${this.skipped} skipped`);
  }
}
