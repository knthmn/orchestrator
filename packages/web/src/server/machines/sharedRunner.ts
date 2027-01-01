import type { Logger } from "pino";

import { GondolinRunner } from "./GondolinRunner.ts";
import type { IdleOwners } from "./MachineCapacity.ts";
import { machinePaths } from "./paths.ts";
import type { Runner } from "./Runner.ts";

declare global {
  var sharedRunners: Map<string, Runner> | undefined;
}

export function getSharedRunner(
  logger: Logger,
  dataDir: string,
  idleOwners: IdleOwners,
): Runner {
  const paths = machinePaths(dataDir);
  globalThis.sharedRunners ??= new Map();
  let runner = globalThis.sharedRunners.get(paths.dataDir);
  if (runner === undefined) {
    runner = new GondolinRunner({ logger, paths, idleOwners });
    globalThis.sharedRunners.set(paths.dataDir, runner);
  }
  return runner;
}
