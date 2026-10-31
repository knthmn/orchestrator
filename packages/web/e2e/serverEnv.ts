import { fileURLToPath } from "node:url";

export const SERVER_PORT = 3000;
export const SERVER_URL = `http://localhost:${String(SERVER_PORT)}`;
export const PLAYWRIGHT_OUTPUT_DIR = "test-results/playwright/results";

// Playwright empties its output directory before it starts the web server, so
// this file only exists when e2e/server.ts started the server for this run.
export const SERVER_ENV_FILE = fileURLToPath(
  new URL(`../${PLAYWRIGHT_OUTPUT_DIR}/server-env.json`, import.meta.url),
);
