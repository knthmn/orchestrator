import { asc, eq, isNull, sql } from "drizzle-orm";

import type {
  AttentionDto,
  AttentionEntryDto,
} from "@/definitions/attention.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  agentAttentionTable,
  deskMessageTable,
} from "@/server/database/message.schema";

type Deps = Pick<Cradle, "database">;

type ReplyRow = {
  agent_id: string;
  name: string;
  sent_at: string;
};

export class AttentionService {
  constructor(private readonly deps: Deps) {}

  async require(
    agentId: string,
    reason: string,
  ): Promise<AttentionDto | undefined> {
    const now = new Date();
    const result = await this.deps.database.execute<{
      agent_id: string;
      reason: string;
      since: string;
      updated_at: string;
    }>(sql`
      INSERT INTO ${agentAttentionTable} (agent_id, reason, since, updated_at)
      SELECT a.id, ${Buffer.from(reason, "utf8")}, ${now.toISOString()}::timestamp, ${now.toISOString()}::timestamp
      FROM ${agentTable} a
      WHERE a.id = ${agentId} AND a.archived_at IS NULL
      ON CONFLICT (agent_id) DO UPDATE
        SET reason = EXCLUDED.reason, updated_at = EXCLUDED.updated_at
      RETURNING agent_id
    `);
    if (result.rows.length === 0) return undefined;
    return this.get(agentId);
  }

  async clear(agentId: string): Promise<boolean> {
    const rows = await this.deps.database
      .delete(agentAttentionTable)
      .where(eq(agentAttentionTable.agentId, agentId))
      .returning({ agentId: agentAttentionTable.agentId });
    return rows.length > 0;
  }

  async get(agentId: string): Promise<AttentionDto | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(agentAttentionTable)
      .where(eq(agentAttentionTable.agentId, agentId));
    return row;
  }

  async list(): Promise<AttentionEntryDto[]> {
    const rows = await this.deps.database
      .select({
        attention: agentAttentionTable,
        agentName: agentTable.name,
        agentSlug: agentTable.slug,
        scopeId: agentTable.scopeId,
      })
      .from(agentAttentionTable)
      .innerJoin(agentTable, eq(agentTable.id, agentAttentionTable.agentId))
      .where(isNull(agentTable.archivedAt))
      .orderBy(asc(agentAttentionTable.since), asc(agentTable.name));
    if (rows.length === 0) return [];
    const replies = await this.deps.database.execute<ReplyRow>(sql`
      SELECT DISTINCT ON (m.recipient_agent_id)
        m.recipient_agent_id AS agent_id,
        m.sender->>'name' AS name,
        to_char(m.sent_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sent_at
      FROM ${deskMessageTable} m
      JOIN ${agentAttentionTable} a ON a.agent_id = m.recipient_agent_id
      WHERE m.sender->>'type' = 'user' AND m.sent_at >= a.since
      ORDER BY m.recipient_agent_id, m.sent_at DESC, m.id DESC
    `);
    const lastReply = new Map(
      replies.rows.map((row) => [
        row.agent_id,
        { name: row.name, at: new Date(row.sent_at) },
      ]),
    );
    return rows.map((row) => ({
      ...row.attention,
      agentName: row.agentName,
      agentSlug: row.agentSlug,
      scopeId: row.scopeId,
      lastReply: lastReply.get(row.attention.agentId) ?? null,
    }));
  }
}
