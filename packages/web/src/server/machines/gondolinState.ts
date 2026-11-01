import { mkdirSync } from "node:fs";

import type { MachinePaths } from "./paths.ts";

export function configureGondolinState(paths: MachinePaths): void {
  for (const dir of [
    paths.gondolin.images,
    paths.gondolin.helpers,
    paths.gondolin.sessions,
    paths.gondolin.certs,
    paths.temp,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  process.env["GONDOLIN_IMAGE_STORE"] = paths.gondolin.images;
  process.env["GONDOLIN_SANDBOX_HELPER_STORE"] = paths.gondolin.helpers;
  process.env["GONDOLIN_SESSIONS_DIR"] = paths.gondolin.sessions;
  process.env["TMPDIR"] = paths.temp;
}
