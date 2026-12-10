import type { Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";

import type { AgentRow, AgentService } from "@/server/services/AgentService";
import { MachineDoc } from "@/server/services/AgentSessionService";

export async function sessionAgent(
  agents: AgentService,
  read: Pick<ToolExecutionApi, "snapshot">,
  context: Context,
): Promise<AgentRow | undefined> {
  const machine = await read.snapshot(MachineDoc, context);
  if (machine === undefined || machine.owner === "") return undefined;
  const agent = await agents.get(machine.owner);
  return agent.isOk() ? agent.value : undefined;
}
