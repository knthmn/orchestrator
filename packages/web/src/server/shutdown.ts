import type { Logger } from "pino";

import { TIMED_OUT, within } from "@/server/within";

const SHUTDOWN_TIMEOUT_MS = 72_000;

declare global {
  var shutdownWork: { logger: Logger; work: () => Promise<void> } | undefined;
}

export function onShutdown(logger: Logger, work: () => Promise<void>): void {
  const registered = globalThis.shutdownWork !== undefined;
  globalThis.shutdownWork = { logger, work };
  if (registered) return;
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      process.exit(1);
    }
    shuttingDown = true;
    const current = globalThis.shutdownWork;
    current?.logger.info({ signal }, "Shutting down");
    void (current?.work() ?? Promise.resolve()).then(
      () => process.exit(0),
      (error: unknown) => {
        current?.logger.error({ err: error }, "The shutdown failed");
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGHUP", shutdown);
}

export async function finishShutdown(
  logger: Logger,
  tasks: readonly Promise<unknown>[],
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  const results = await within(timeoutMs, Promise.allSettled(tasks));
  if (results === TIMED_OUT) {
    logger.error("The shutdown did not finish in time");
    return;
  }
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason as unknown] : [],
  );
  if (errors.length > 0) throw new AggregateError(errors);
}
