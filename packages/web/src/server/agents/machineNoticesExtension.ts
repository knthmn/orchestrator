import {
  defineExtension,
  type Extension,
  hook,
  ToolTask,
} from "@earendil-works/pi-durable";

import type { Cradle } from "@/server/cradle";
import { MachineDoc } from "@/server/services/AgentSessionService";

export function createMachineNoticesExtension(
  deps: Pick<Cradle, "runner">,
): Extension {
  return defineExtension({
    name: "machine-notices",
    hooks: [
      hook(ToolTask, {
        afterTool: async (call, result, api, context) => {
          if (call.parent !== undefined) return undefined;
          const machine = await api.snapshot(MachineDoc, context);
          if (machine === undefined || machine.owner === "") return undefined;
          const notice = await deps.runner.takeNotice(machine.owner);
          if (notice === undefined) return undefined;
          return {
            ...result,
            diagnostics: [
              ...(result.diagnostics ?? []),
              { severity: "warn", code: "machine_notice", message: notice },
            ],
          };
        },
      }),
    ],
  });
}
