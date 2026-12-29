import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  reporter: process.env.FRAPE_CI_ANNOTATIONS === "true" ? [["./e2e/ci-reporter.ts"]] : undefined,
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: "https://localhost:8080",
    trace: "off", screenshot: "off", video: "off",
  },
  projects: ["chromium", "firefox", "webkit"].map(name => ({
    name, use: { browserName: name as "chromium" | "firefox" | "webkit" },
  })),
});
