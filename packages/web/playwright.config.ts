import process from "process";

import { defineConfig, devices } from "@playwright/test";

import { PLAYWRIGHT_OUTPUT_DIR, SERVER_URL } from "./e2e/serverEnv";

const isCI = process.env["CI"] === "true";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 1 : "100%",
  reporter: [
    ["html", { outputFolder: "test-results/playwright/html" }],
    ["junit", { outputFile: "test-results/playwright/junit.xml" }],
  ],
  outputDir: PLAYWRIGHT_OUTPUT_DIR,
  webServer: {
    command: `node e2e/server.ts ${isCI ? "prod" : "dev"}`,
    url: SERVER_URL,
    reuseExistingServer: !isCI,
    timeout: 300_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
    stdout: "pipe",
  },
  use: {
    trace: "on-first-retry",
    baseURL: SERVER_URL,
    actionTimeout: 15000,
    navigationTimeout: 15000,
  },
  expect: {
    toHaveScreenshot: {
      threshold: 0.02,
    },
  },
  projects: [
    {
      name: "Desktop Chrome",
      use: { ...devices["Desktop Chrome"] },
      grepInvert: /@mobile/,
    },
    {
      name: "Mobile Chrome",
      use: { ...devices["Pixel 5"] },
      // The lead's desk is shared, so its chat runs in one project.
      testIgnore: /leadChat\.spec\.ts/,
      grepInvert: /@desktop/,
    },
  ],
});
