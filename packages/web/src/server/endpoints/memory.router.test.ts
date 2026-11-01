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
    const facts = await call(router.list, { category: "fact" }, context());
    expect(facts.entries.map((entry) => entry.category)).toEqual(["fact"]);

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

  it("says when more entries exist than the list shows", async () => {
    const { database } = getContainer().cradle;
    await database.insert(memoryEntryTable).values(
      Array.from({ length: MEMORY_LIST_LIMIT + 1 }, (_, index) => ({
        id: randomUUID(),
        category: "fact" as const,
        content: `Fact ${String(index)}`,
      })),
    );

    const list = await call(router.list, {}, context());
    expect(list.entries).toHaveLength(MEMORY_LIST_LIMIT);
    expect(list.hasMore).toBe(true);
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
