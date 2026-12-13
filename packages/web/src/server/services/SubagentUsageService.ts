import { ROOT_CONVERSATION_ID, UsageDoc } from "@earendil-works/pi-durable";
import { and, eq, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import type { SubagentUsageDto } from "@/definitions/subagent.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  durableDocumentRevisionTable as revision,
  durableDocumentTable as doc,
  durableSessionTable as session,
} from "@/server/database/durable.schema";

const UsageLedger = z.object({
  models: z.record(
    z.string(),
    z.object({
      input: z.int().nonnegative(),
      output: z.int().nonnegative(),
    }),
  ),
});

export class SubagentUsageService {
  constructor(private readonly deps: Pick<Cradle, "database">) {}

  async read(
    agentId: string,
  ): Promise<Result<SubagentUsageDto, { type: "AGENT_NOT_FOUND" }>> {
    const rows = await this.deps.database
      .select({ conversationId: doc.ownerId, content: revision.content })
      .from(agentTable)
      .leftJoin(session, eq(session.id, agentTable.deskSessionId))
      .leftJoin(
        doc,
        and(
          eq(doc.sessionKey, session.key),
          eq(doc.scopeKind, "conversation"),
          eq(doc.kind, JSON.stringify(UsageDoc.definition.kind)),
          isNull(doc.retiredSeq),
        ),
      )
      .leftJoin(
        revision,
        and(
          eq(revision.sessionKey, doc.sessionKey),
          eq(revision.documentId, doc.id),
          eq(revision.kind, "base"),
        ),
      )
      .where(eq(agentTable.id, agentId))
      .orderBy(doc.ownerId);
    if (rows.length === 0) return err({ type: "AGENT_NOT_FOUND" });
    let parentTotalTokens = 0;
    const children = [];
    for (const { conversationId, content } of rows) {
      if (conversationId === null || content === null) continue;
      const ledger = UsageLedger.parse(JSON.parse(content));
      let inputTokens = 0;
      let outputTokens = 0;
      for (const usage of Object.values(ledger.models)) {
        inputTokens += usage.input;
        outputTokens += usage.output;
      }
      parentTotalTokens += inputTokens + outputTokens;
      if (conversationId !== ROOT_CONVERSATION_ID)
        children.push({ conversationId, inputTokens, outputTokens });
    }
    return ok({
      parentTotalTokens,
      subagents: children.map((row) => ({
        ...row,
        share:
          parentTotalTokens === 0
            ? null
            : (row.inputTokens + row.outputTokens) / parentTotalTokens,
      })),
    });
  }
}
