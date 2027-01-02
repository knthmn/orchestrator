import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

import { MachineLostError } from "@/server/machines/machineErrors";
import { within } from "@/server/within";

const REMOVE_TIMEOUT_MS = 5_000;

export async function removeCommandHome(
  env: ExecutionEnv,
  home: string,
  failure: Error | undefined,
): Promise<void> {
  if (failure?.cause instanceof MachineLostError) return;
  await within(
    REMOVE_TIMEOUT_MS,
    env.remove(home, { recursive: true, force: true }, BACKGROUND_CONTEXT),
  );
}
