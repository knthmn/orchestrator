import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  durableSessionTable,
  durableTaskTable,
} from "@/server/database/durable.schema";
import { agentsRouter as router } from "@/server/endpoints/agents.router";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

describe("agents router", () => {
  const { getContainer } = useTestDependencies();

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

  it("creates, lists, updates, archives and revives agents", async () => {
    const created = await call(
      router.create,
      { name: "Web Dev", role: "Builds", instructions: "" },
      context(),
    );
    const updated = await call(
      router.update,
      { agentId: created.id, role: "Builds the web app" },
      context(),
    );
    const archived = await call(
      router.archive,
      { agentId: created.id },
      context(),
    );
    const list = await call(router.list, undefined, context());
    const revived = await call(
      router.revive,
      { agentId: created.id },
      context(),
    );

    expect(created).toMatchObject({ name: "Web Dev", managesScope: false });
    expect(created.id.replaceAll("-", "")).toMatch(
      new RegExp(`^${created.address}`),
    );
    expect(updated.role).toBe("Builds the web app");
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(list.agents.map((agent) => agent.name)).toEqual(["Lead", "Web Dev"]);
    expect(revived.archivedAt).toBeNull();
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("replaces normalized tags and combines renamed tags across active and archived agents", async () => {
    const input = { role: "", instructions: "" } as const;
    const first = await call(
      router.create,
      { ...input, name: "First", tags: [" Old ", "old", "new"] },
      context(),
    );
    const second = await call(
      router.create,
      { ...input, name: "Second" },
      context(),
    );
    const forgedUpdate = { agentId: second.id, createdByAgentId: first.id };
    expect(
      (await call(router.update, forgedUpdate, context())).createdByAgentId,
    ).toBeNull();
    expect(first.tags).toEqual(["old", "new"]);
    expect(second).toMatchObject({ tags: [], createdByAgentId: null });
    await call(router.update, { agentId: second.id, tags: ["old"] }, context());
    await call(router.archive, { agentId: first.id }, context());
    await expect(
      call(router.renameTag, { from: "OLD", to: " New " }, context()),
    ).rejects.toMatchObject({ code: "TAG_MERGE_REQUIRED", status: 409 });
    expect(await call(router.listTags, undefined, context())).toEqual([
      { tag: "new", count: 1 },
      { tag: "old", count: 2 },
    ]);
    await call(
      router.renameTag,
      { from: "OLD", to: " New ", allowMerge: true },
      context(),
    );
    expect(await call(router.listTags, undefined, context())).toEqual([
      { tag: "new", count: 2 },
    ]);
    await call(router.deleteTag, { tag: "new" }, context());
    expect(await call(router.listTags, undefined, context())).toEqual([]);
    expect(
      (await call(router.get, { agentId: second.id }, context())).tags,
    ).toEqual([]);
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("does not silently merge concurrent renames to an unused name", async () => {
    const input = { role: "", instructions: "" };
    await call(
      router.create,
      { ...input, name: "Concurrent first", tags: ["first"] },
      context(),
    );
    const archived = await call(
      router.create,
      { ...input, name: "Concurrent second", tags: ["second"] },
      context(),
    );
    await call(router.archive, { agentId: archived.id }, context());
    const renames = await Promise.allSettled(
      ["first", "second"].map((from) =>
        call(router.renameTag, { from, to: "target" }, context()),
      ),
    );
    expect(
      renames.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      renames.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "TAG_MERGE_REQUIRED", status: 409 } });
    const labels = await call(router.listTags, undefined, context());
    expect(labels).toHaveLength(2);
    expect(labels).toContainEqual({ tag: "target", count: 1 });
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("reports each agent's machine and activity", async () => {
    const { cradle } = getContainer();
    const busy = await call(
      router.create,
      { name: "Busy", role: "", instructions: "" },
      context(),
    );
    (cradle.runner as TestLocalRunner).statuses.set(busy.id, {
      state: "on",
      memoryUsedBytes: 512,
      memoryTotalBytes: 2048,
      cpuPercent: 12.5,
    });

    const list = await call(router.list, undefined, context());

    const lead = list.agents.find((agent) => agent.name === "Lead");
    expect(list.machines).toHaveLength(list.agents.length);
    expect(list.machines).toContainEqual({ agentId: lead?.id, state: "off" });
    expect(list.machines).toContainEqual({
      agentId: busy.id,
      state: "on",
      memoryUsedBytes: 512,
      memoryTotalBytes: 2048,
      cpuPercent: 12.5,
    });
    expect(list.activity).toContainEqual({
      agentId: busy.id,
      working: false,
      failed: false,
    });
  });

  it("lists an agent as working while only a subagent works", async () => {
    const busy = await call(
      router.create,
      { name: "Delegator", role: "", instructions: "" },
      context(),
    );
    const { database } = getContainer().cradle;
    const [row] = await database
      .select({ key: durableSessionTable.key })
      .from(agentTable)
      .innerJoin(
        durableSessionTable,
        eq(durableSessionTable.id, agentTable.deskSessionId),
      )
      .where(eq(agentTable.id, busy.id));
    const key = row?.key ?? 0;
    await database.insert(durableTaskTable).values({
      sessionKey: key,
      id: 1_000_001,
      conversationId: 1_000_001,
      kind: '"pi.generation"',
      status: "running",
      abortRequested: false,
      background: false,
      record: "{}",
    });
    try {
      const list = await call(router.list, undefined, context());
      expect(list.activity).toContainEqual(
        expect.objectContaining({ agentId: busy.id, working: true }),
      );
    } finally {
      await database
        .delete(durableTaskTable)
        .where(
          and(
            eq(durableTaskTable.sessionKey, key),
            eq(durableTaskTable.id, 1_000_001),
          ),
        );
    }
  });

  it("reports a taken name and refuses to archive a default agent", async () => {
    await call(
      router.create,
      { name: "Twin", role: "", instructions: "" },
      context(),
    );
    const lead = await rootDefaultAgent(getContainer().cradle);

    await expect(
      call(
        router.create,
        { name: "twin", role: "", instructions: "" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    await expect(
      call(router.archive, { agentId: lead.id }, context()),
    ).rejects.toMatchObject({
      code: "AGENT_IS_DEFAULT",
      data: { scope: "Organization" },
    });
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("returns 404 for a missing pool without changing existing agents", async () => {
    const existing = await call(
      router.create,
      { name: "Pool owner", role: "", instructions: "" },
      context(),
    );
    const poolId = randomUUID();
    const before = await call(router.list, undefined, context());

    await expect(
      call(
        router.create,
        { name: "Missing pool", role: "", instructions: "", poolId },
        context(),
      ),
    ).rejects.toMatchObject({ code: "POOL_NOT_FOUND", status: 404 });
    await expect(
      call(
        router.update,
        { agentId: existing.id, name: "Changed", poolId },
        context(),
      ),
    ).rejects.toMatchObject({ code: "POOL_NOT_FOUND", status: 404 });

    const after = await call(router.list, undefined, context());
    expect(after.agents).toEqual(before.agents);
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("refuses a caller who is not signed in", async () => {
    await expect(
      call(router.list, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
