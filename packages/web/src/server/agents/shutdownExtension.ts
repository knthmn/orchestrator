import {
  defineExtension,
  type Extension,
  hook,
  ToolTask,
} from "@earendil-works/pi-durable";

import type { Cradle } from "@/server/cradle";

const RECHECK_MS = 5_000;

export function createShutdownExtension(
  deps: Pick<Cradle, "runner">,
): Extension {
  return defineExtension({
    name: "shutdown",
    hooks: [
      hook(ToolTask, {
        beforeTool: (call) =>
          deps.runner.stopping && call.parent === undefined
            ? { sleep: { until: Date.now() + RECHECK_MS } }
            : undefined,
      }),
    ],
  });
}
