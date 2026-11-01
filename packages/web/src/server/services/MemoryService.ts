import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  MemoryCategory,
  MemoryEntryDto,
  MemoryWriterDto,
} from "@/definitions/memory.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";

type Deps = Pick<Cradle, "database">;

export type MemoryEntryRow = typeof memoryEntryTable.$inferSelect;

export type MemoryError = { type: "MEMORY_ENTRY_NOT_FOUND" };

export type MemoryWriter = { agentId: string } | { userId: string };

export type MemorySearch = {
  query?: string | undefined;
  category?: MemoryCategory | undefined;
  limit: number;
};

export type MemoryChanges = {
  category?: MemoryCategory | undefined;
  content?: string | undefined;
};

export class MemoryService {
  constructor(private readonly deps: Deps) {}

  async search(search: MemorySearch): Promise<MemoryEntryDto[]> {
    const query =
      search.query === undefined || search.query.trim() === ""
        ? undefined
        : sql`websearch_to_tsquery('english', ${search.query})`;
    const conditions: SQL[] = [];
    if (query !== undefined)
      conditions.push(sql`${memoryEntryTable.search} @@ ${query}`);
    if (search.category !== undefined)
      conditions.push(eq(memoryEntryTable.category, search.category));
    const rows = await this.deps.database
      .select()
      .from(memoryEntryTable)
      .where(and(...conditions))
      .orderBy(
        ...(query === undefined
          ? []
          : [desc(sql`ts_rank(${memoryEntryTable.search}, ${query})`)]),
        desc(memoryEntryTable.updatedAt),
      )
      .limit(search.limit);
    return this.#toDtos(rows);
  }

  async get(id: string): Promise<Result<MemoryEntryDto, MemoryError>> {
    const [row] = await this.deps.database
      .select()
      .from(memoryEntryTable)
      .where(eq(memoryEntryTable.id, id));
    if (row === undefined) return err({ type: "MEMORY_ENTRY_NOT_FOUND" });
    const [dto] = await this.#toDtos([row]);
    return dto === undefined
      ? err({ type: "MEMORY_ENTRY_NOT_FOUND" })
      : ok(dto);
  }

  async add(
    input: { category: MemoryCategory; content: string },
    writer: MemoryWriter,
    options: { id?: string } = {},
  ): Promise<MemoryEntryDto> {
    const id = options.id ?? randomUUID();
    const by = writerColumns(writer);
    const [row] = await this.deps.database
      .insert(memoryEntryTable)
      .values({
        id,
        category: input.category,
        content: input.content,
        createdByAgentId: by.agentId,
        createdByUserId: by.userId,
        updatedByAgentId: by.agentId,
        updatedByUserId: by.userId,
      })
      .onConflictDoNothing()
      .returning();
    const added = await this.get(row?.id ?? id);
    if (added.isErr()) throw new Error(`The memory entry ${id} is missing`);
    return added.value;
  }

  async update(
    id: string,
    changes: MemoryChanges,
    writer: MemoryWriter,
  ): Promise<Result<MemoryEntryDto, MemoryError>> {
    const by = writerColumns(writer);
    const [row] = await this.deps.database
      .update(memoryEntryTable)
      .set({
        ...(changes.category === undefined
          ? {}
          : { category: changes.category }),
        ...(changes.content === undefined ? {} : { content: changes.content }),
        updatedByAgentId: by.agentId,
        updatedByUserId: by.userId,
        updatedAt: sql`now()`,
      })
      .where(eq(memoryEntryTable.id, id))
      .returning();
    if (row === undefined) return err({ type: "MEMORY_ENTRY_NOT_FOUND" });
    const [dto] = await this.#toDtos([row]);
    return dto === undefined
      ? err({ type: "MEMORY_ENTRY_NOT_FOUND" })
      : ok(dto);
  }

  async remove(id: string): Promise<Result<void, MemoryError>> {
    const [row] = await this.deps.database
      .delete(memoryEntryTable)
      .where(eq(memoryEntryTable.id, id))
      .returning({ id: memoryEntryTable.id });
    return row === undefined
      ? err({ type: "MEMORY_ENTRY_NOT_FOUND" })
      : ok(undefined);
  }

  async #toDtos(rows: MemoryEntryRow[]): Promise<MemoryEntryDto[]> {
    const agentIds = unique(
      rows.flatMap((row) => [row.createdByAgentId, row.updatedByAgentId]),
    );
    const userIds = unique(
      rows.flatMap((row) => [row.createdByUserId, row.updatedByUserId]),
    );
    const [agents, users] = await Promise.all([
      agentIds.length === 0
        ? []
        : this.deps.database
            .select({ id: agentTable.id, name: agentTable.name })
            .from(agentTable)
            .where(inArray(agentTable.id, agentIds)),
      userIds.length === 0
        ? []
        : this.deps.database
            .select({
              id: userTable.id,
              name: userTable.name,
              email: userTable.email,
            })
            .from(userTable)
            .where(inArray(userTable.id, userIds)),
    ]);
    const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
    const userNames = new Map(
      users.map((user) => [user.id, user.name === "" ? user.email : user.name]),
    );
    const writer = (
      agentId: string | null,
      userId: string | null,
    ): MemoryWriterDto | null => {
      const agentName = agentId === null ? undefined : agentNames.get(agentId);
      if (agentId !== null && agentName !== undefined)
        return { type: "agent", agentId, name: agentName };
      const userName = userId === null ? undefined : userNames.get(userId);
      if (userId !== null && userName !== undefined)
        return { type: "user", userId, name: userName };
      return null;
    };
    return rows.map((row) => ({
      id: row.id,
      category: row.category,
      content: row.content,
      createdBy: writer(row.createdByAgentId, row.createdByUserId),
      updatedBy: writer(row.updatedByAgentId, row.updatedByUserId),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }
}

function writerColumns(writer: MemoryWriter) {
  return "agentId" in writer
    ? { agentId: writer.agentId, userId: null }
    : { agentId: null, userId: writer.userId };
}

function unique(values: (string | null)[]): string[] {
  return [...new Set(values.filter((value) => value !== null))];
}
