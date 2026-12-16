import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { isNotNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { MEMORY_LIST_LIMIT } from "@/definitions/memory.defn";
import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import { memoryRouter as router } from "@/server/endpoints/memory.router";
import { useTestDependencies } from "@/server/testUtils";

describe("memory router", () => {
  const { getContainer } = useTestDependencies();

  beforeAll(async () => {
    await getContainer().cradle.database.insert(userTable).values({
      id: "user-1",
      name: "Ann",
      email: "a@x.y",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  const context = (signedIn = true) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    signedIn
                      ? {
                          user: { id: "user-1", name: "Ann", email: "a@x.y" },
                          session: { id: "session-1" },
                        }
                      : null,
                  ),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  it("creates, lists, searches, updates and removes entries", async () => {
    const created = await call(
      router.create,
      { category: "preference", content: "  Ann likes short answers. " },
      context(),
    );
    await call(
      router.create,
      { category: "fact", content: "The server runs on a Mac." },
      context(),
    );
    expect(created).toMatchObject({
      content: "Ann likes short answers.",
      createdBy: { type: "user", userId: "user-1", name: "Ann" },
    });

    const all = await call(router.list, {}, context());
    expect(all.entries).toHaveLength(2);
    expect(all.hasMore).toBe(false);

    const id = randomUUID();
    const once = { id, category: "fact", content: "Sent twice." } as const;
    await call(router.create, once, context());
    await call(router.create, once, context());
    const twice = await call(router.list, { query: "twice" }, context());
    expect(twice.entries).toHaveLength(1);
    await call(router.remove, { entryId: id }, context());
    const found = await call(router.list, { query: "answers" }, context());
    expect(found.entries.map((entry) => entry.id)).toEqual([created.id]);
    const facts = await call(router.list, { categories: ["fact"] }, context());
    expect(facts.entries.map((entry) => entry.category)).toEqual(["fact"]);
    const both = await call(
      router.list,
      { categories: ["fact", "preference"] },
      context(),
    );
    expect(both.entries).toHaveLength(2);

    const updated = await call(
      router.update,
      { entryId: created.id, category: "convention" },
      context(),
    );
    expect(updated).toMatchObject({
      category: "convention",
      content: "Ann likes short answers.",
    });

    await call(router.remove, { entryId: created.id }, context());
    await expect(
      call(router.remove, { entryId: created.id }, context()),
    ).rejects.toMatchObject({ code: "MEMORY_ENTRY_NOT_FOUND" });
    await expect(
      call(router.update, { entryId: randomUUID(), content: "x" }, context()),
    ).rejects.toMatchObject({ code: "MEMORY_ENTRY_NOT_FOUND" });
    await expect(
      call(router.update, { entryId: randomUUID() }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("puts new entries in the root, filters by scope and moves entries", async () => {
    const { scopes, database } = getContainer().cradle;
    const root = await scopes.root();
    const team = (
      await scopes.create({ name: "Router Team", parentId: root.id })
    )._unsafeUnwrap();
    await database
      .delete(memoryEntryTable)
      .where(isNotNull(memoryEntryTable.id));
    try {
      const top = await call(
        router.create,
        { category: "fact", content: "Top entry." },
        context(),
      );
      expect(top.scopeId).toBe(root.id);
      const low = await call(
        router.create,
        { category: "fact", content: "Team entry.", scopeId: team.id },
        context(),
      );
      expect(low.scopeId).toBe(team.id);

      const inTeam = await call(
        router.list,
        { scopeIds: [team.id] },
        context(),
      );
      expect(inTeam.entries.map((entry) => entry.id)).toEqual([low.id]);

      const moved = await call(
        router.update,
        { entryId: top.id, scopeId: team.id },
        context(),
      );
      expect(moved).toMatchObject({ scopeId: team.id, content: "Top entry." });
      const after = await call(router.list, { scopeIds: [root.id] }, context());
      expect(after.entries.map((entry) => entry.id).sort()).toEqual(
        [top.id, low.id].sort(),
      );

      await expect(
        call(
          router.create,
          { category: "fact", content: "Lost.", scopeId: randomUUID() },
          context(),
        ),
      ).rejects.toMatchObject({ code: "SCOPE_NOT_FOUND" });
      await expect(
        call(
          router.update,
          { entryId: top.id, scopeId: randomUUID() },
          context(),
        ),
      ).rejects.toMatchObject({ code: "SCOPE_NOT_FOUND" });
    } finally {
      await database
        .delete(memoryEntryTable)
        .where(isNotNull(memoryEntryTable.id));
      await scopes.delete(team.id);
    }
  });

  it("sorts by scope name, then date, and keeps descendant filtering", async () => {
    const { database, scopes } = getContainer().cradle;
    await database
      .delete(memoryEntryTable)
      .where(isNotNull(memoryEntryTable.id));
    const root = await scopes.root();
    const alpha = (
      await scopes.create({ name: "Alpha", parentId: root.id })
    )._unsafeUnwrap();
    const beta = (
      await scopes.create({ name: "Beta", parentId: alpha.id })
    )._unsafeUnwrap();
    const sibling = (
      await scopes.create({ name: "Sibling", parentId: root.id })
    )._unsafeUnwrap();
    try {
      const a = await call(
        router.create,
        { scopeId: alpha.id, category: "fact", content: "Matching alpha." },
        context(),
      );
      const b = await call(
        router.create,
        { scopeId: beta.id, category: "fact", content: "Matching beta." },
        context(),
      );
      await call(
        router.create,
        { scopeId: sibling.id, category: "fact", content: "Matching sibling." },
        context(),
      );
      const sorted = await call(
        router.list,
        { scopeIds: [alpha.id], query: "matching", sort: "scope" },
        context(),
      );
      expect(sorted.entries.map((entry) => entry.id)).toEqual([a.id, b.id]);
      const dated = await call(
        router.list,
        { scopeIds: [alpha.id], sort: "date" },
        context(),
      );
      expect(dated.entries.map((entry) => entry.id)).toEqual([b.id, a.id]);
      const missing = await call(
        router.list,
        { scopeIds: [randomUUID()] },
        context(),
      );
      expect(missing.entries).toEqual([]);
      const several = await call(
        router.list,
        { scopeIds: [beta.id, sibling.id], query: "matching", sort: "scope" },
        context(),
      );
      expect(several.entries).toHaveLength(2);
      expect(several.entries.map((entry) => entry.id)).toContain(b.id);
    } finally {
      await database
        .delete(memoryEntryTable)
        .where(isNotNull(memoryEntryTable.id));
      await scopes.delete(beta.id);
      await scopes.delete(alpha.id);
      await scopes.delete(sibling.id);
    }
  });

  it("says when more entries exist than the list shows", async () => {
    const { database, scopes } = getContainer().cradle;
    const scopeId = (await scopes.root()).id;
    await database.insert(memoryEntryTable).values(
      Array.from({ length: MEMORY_LIST_LIMIT + 1 }, (_, index) => ({
        id: randomUUID(),
        scopeId,
        category: "fact" as const,
        content: `Fact ${String(index)}`,
      })),
    );

    const list = await call(router.list, {}, context());
    expect(list.entries).toHaveLength(MEMORY_LIST_LIMIT);
    expect(list.hasMore).toBe(true);
    const next = await call(
      router.list,
      { offset: MEMORY_LIST_LIMIT },
      context(),
    );
    expect(next.entries).toHaveLength(1);
    expect(next.hasMore).toBe(false);
    expect(
      next.entries.some((entry) =>
        list.entries.some((first) => first.id === entry.id),
      ),
    ).toBe(false);
    await database
      .delete(memoryEntryTable)
      .where(isNotNull(memoryEntryTable.id));
  });

  it("refuses a caller who is not signed in", async () => {
    await expect(call(router.list, {}, context(false))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});
