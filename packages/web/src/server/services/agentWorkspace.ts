import { eq } from "drizzle-orm";

import { AgentId } from "@/definitions/agent.defn";
import { agentTable } from "@/server/database/agent.schema";
import type { Drizzle } from "@/server/database/database";
import type { Workspace } from "@/server/machines/Runner";

export async function agentWorkspace(
  database: Drizzle,
  owner: string,
): Promise<Workspace> {
  if (!AgentId.safeParse(owner).success) return "host";
  const [agent] = await database
    .select({ workspace: agentTable.workspace })
    .from(agentTable)
    .where(eq(agentTable.id, owner));
  return agent?.workspace ?? "host";
}
