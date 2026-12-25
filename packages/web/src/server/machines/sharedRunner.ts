import type { Logger } from "pino";

import { GondolinRunner } from "./GondolinRunner.ts";
import { machinePaths } from "./paths.ts";
import type { Runner, Workspace } from "./Runner.ts";

declare global {
  var sharedRunners: Map<string, Runner> | undefined;
}

export function getSharedRunner(
  logger: Logger,
  dataDir: string,
  workspace: (owner: string) => Promise<Workspace>,
): Runner {
  const paths = machinePaths(dataDir);
  globalThis.sharedRunners ??= new Map();
  let runner = globalThis.sharedRunners.get(paths.dataDir);
  if (runner === undefined) {
    runner = new GondolinRunner({ logger, paths, workspace });
    globalThis.sharedRunners.set(paths.dataDir, runner);
  }
  return runner;
}
