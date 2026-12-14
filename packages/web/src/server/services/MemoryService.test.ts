import { randomUUID } from "node:crypto";

import { eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import type { MemoryCategory } from "@/definitions/memory.defn";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import type { MemoryWriter } from "@/server/services/MemoryService";
import { useTestDependencies } from "@/server/testUtils";

describe("MemoryService", () => {
  const { getContainer } = useTestDependencies();
  const agentId = randomUUID();
  const userId = "memory-user";

  beforeAll(async () => {
    const { database } = getContainer().cradle;
    await database.insert(agentTable).values({
      id: agentId,
      address: agentId.replaceAll("-", "").slice(0, 8),
      name: "Web Dev",
      role: "",
      instructions: "",
      deskSessionId: randomUUID(),
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      scopeId: (await getContainer().cradle.scopes.root()).id,
    });
    await database.insert(userTable).values({
      id: userId,
      name: "Ann",
      email: "ann@example.com",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  const add = async (
    input: { category: MemoryCategory; content: string; scopeId?: string },
    writer: MemoryWriter,
    options: { id?: string } = {},
  ) => {
    const { memory, scopes } = getContainer().cradle;
    const added = await memory.add(
      { scopeId: (await scopes.root()).id, ...input },
      writer,
      options,
    );
    return added._unsafeUnwrap();
  };

  afterEach(async () => {
    await getContainer()
      .cradle.database.delete(memoryEntryTable)
      .where(isNotNull(memoryEntryTable.id));
  });

  it("adds, updates and removes an entry with its writers", async () => {
    const { memory } = getContainer().cradle;
    const added = await add(
      { category: "convention", content: "Use pnpm through vp." },
      { agentId },
    );
    expect(added).toMatchObject({
      category: "convention",
      content: "Use pnpm through vp.",
      createdBy: { type: "agent", agentId, name: "Web Dev" },
      updatedBy: { type: "agent", agentId, name: "Web Dev" },
    });

    const updated = (
      await memory.update(
        added.id,
        { content: "Run pnpm only through vp." },
        { userId },
      )
    )._unsafeUnwrap();
    expect(updated).toMatchObject({
      category: "convention",
      content: "Run pnpm only through vp.",
      createdBy: { type: "agent", name: "Web Dev" },
      updatedBy: { type: "user", userId, name: "Ann" },
    });
    expect(updated.updatedAt.getTime()).toBeGreaterThan(
      added.updatedAt.getTime(),
    );

    expect((await memory.remove(added.id)).isOk()).toBe(true);
    expect((await memory.get(added.id))._unsafeUnwrapErr()).toEqual({
      type: "MEMORY_ENTRY_NOT_FOUND",
    });
  });

  it("adds an entry with a given ID once", async () => {
    const { memory } = getContainer().cradle;
    const id = randomUUID();
    const input = { category: "fact", content: "The VM is Debian." } as const;
    await add(input, { agentId }, { id });
    const again = await add(
      { ...input, content: "Changed" },
      { agentId },
      { id },
    );
    expect(again.content).toBe("The VM is Debian.");
    expect(await memory.search({ limit: 10 })).toHaveLength(1);
  });

  it("reports a missing entry", async () => {
    const { memory } = getContainer().cradle;
    const id = randomUUID();
    expect(
      (await memory.update(id, { content: "x" }, { agentId })).isErr(),
    ).toBe(true);
    expect((await memory.remove(id)).isErr()).toBe(true);
  });

  it("finds entries by full-text search and filters by category", async () => {
    const { memory } = getContainer().cradle;
    await add(
      { category: "preference", content: "Ann wants short answers." },
      { userId },
    );
    await add(
      { category: "lesson", content: "Testing the VM needs HVF on macOS." },
      { agentId },
    );
    await add(
      { category: "convention", content: "Run the tests before each commit." },
      { agentId },
    );

    const tests = await memory.search({ query: "test", limit: 10 });
    expect(tests.map((entry) => entry.category).sort()).toEqual([
      "convention",
      "lesson",
    ]);
    const lessons = await memory.search({
      query: "tests",
      categories: ["lesson"],
      limit: 10,
    });
    expect(lessons.map((entry) => entry.content)).toEqual([
      "Testing the VM needs HVF on macOS.",
    ]);
    expect(await memory.search({ query: "kubernetes", limit: 10 })).toEqual([]);
  });

  it("lists the newest entries without a query, up to the limit", async () => {
    const { memory } = getContainer().cradle;
    for (const content of ["first", "second", "third"]) {
      await add({ category: "fact", content }, { agentId });
    }
    const newest = await memory.search({ limit: 2 });
    expect(newest.map((entry) => entry.content)).toEqual(["third", "second"]);

    const first = (await memory.search({ query: "first", limit: 1 }))[0];
    if (first === undefined) throw new Error("The entry is missing");
    await memory.update(first.id, { content: "first, changed" }, { userId });
    const changed = await memory.search({ limit: 1 });
    expect(changed.map((entry) => entry.content)).toEqual(["first, changed"]);
  });

  it("forgets a writer that is deleted", async () => {
    const { memory, database } = getContainer().cradle;
    const otherId = randomUUID();
    await database.insert(agentTable).values({
      id: otherId,
      address: otherId.replaceAll("-", "").slice(0, 8),
      name: "Temp",
      role: "",
      instructions: "",
      deskSessionId: randomUUID(),
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      scopeId: (await getContainer().cradle.scopes.root()).id,
    });
    const added = await add(
      { category: "fact", content: "Temporary" },
      { agentId: otherId },
    );
    await database.delete(agentTable).where(eq(agentTable.id, otherId));
    const after = (await memory.get(added.id))._unsafeUnwrap();
    expect(after.createdBy).toBeNull();
  });

  it("filters by scope, moves an entry and refuses a missing scope", async () => {
    const { memory, scopes } = getContainer().cradle;
    const root = await scopes.root();
    const team = (
      await scopes.create({ name: "Memory Team", parentId: root.id })
    )._unsafeUnwrap();
    try {
      const top = await add({ category: "fact", content: "Top" }, { userId });
      const low = await add(
        { category: "fact", content: "Low", scopeId: team.id },
        { agentId },
      );
      expect(low.scopeId).toBe(team.id);
      const inRoot = await memory.search({ scopeIds: [root.id], limit: 10 });
      expect(inRoot.map((entry) => entry.content)).toEqual(["Top"]);
      const both = await memory.search({
        scopeIds: [team.id, root.id],
        limit: 10,
      });
      expect(both.map((entry) => entry.content).sort()).toEqual(["Low", "Top"]);

      const moved = (
        await memory.update(top.id, { scopeId: team.id }, { userId })
      )._unsafeUnwrap();
      expect(moved).toMatchObject({ scopeId: team.id, content: "Top" });
      expect((await scopes.delete(team.id))._unsafeUnwrapErr().type).toBe(
        "SCOPE_NOT_EMPTY",
      );

      expect(
        (
          await memory.update(
            low.id,
            { content: "Guarded" },
            { userId },
            { inScopeId: root.id },
          )
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "MEMORY_ENTRY_NOT_FOUND" });
      expect(
        (
          await memory.remove(low.id, { inScopeId: root.id })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "MEMORY_ENTRY_NOT_FOUND" });
      expect((await memory.get(low.id))._unsafeUnwrap().content).toBe("Low");
      expect((await memory.remove(low.id, { inScopeId: team.id })).isOk()).toBe(
        true,
      );

      const missing = randomUUID();
      expect(
        (
          await memory.add(
            { scopeId: missing, category: "fact", content: "Lost" },
            { userId },
          )
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "SCOPE_NOT_FOUND" });
      expect(
        (
          await memory.update(top.id, { scopeId: missing }, { userId })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "SCOPE_NOT_FOUND" });
    } finally {
      await getContainer()
        .cradle.database.delete(memoryEntryTable)
        .where(isNotNull(memoryEntryTable.id));
      await scopes.delete(team.id);
    }
  });
});
