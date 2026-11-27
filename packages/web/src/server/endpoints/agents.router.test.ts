import { call } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentsRouter as router } from "@/server/endpoints/agents.router";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

describe("agents router", () => {
  const { getContainer } = useTestDependencies();

  const context = (signedIn = true, userId = "user-1") => {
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
                          user: { id: userId, name: "Ann", email: "a@x.y" },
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
      { name: "Web Dev", role: "Builds", instructions: "", tier: "small" },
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

    expect(created).toMatchObject({ slug: "web-dev", managesScope: false });
    expect(updated.role).toBe("Builds the web app");
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(list.agents.map((agent) => agent.slug)).toEqual(["lead", "web-dev"]);
    expect(revived.archivedAt).toBeNull();
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("reports unread messages to people per user until the user opens the desk", async () => {
    const { cradle } = getContainer();
    const { userTable } = await import("@/server/database/auth.schema");
    for (const id of ["user-1", "user-2"]) {
      await cradle.database
        .insert(userTable)
        .values({
          id,
          name: id,
          email: `${id}@x.y`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing();
    }
    const web = await call(
      router.create,
      { name: "Reader", role: "", instructions: "", tier: "small" },
      context(),
    );
    await cradle.peopleMessages.post(web.id, {
      text: "Done with the build.",
      quotes: [],
      requestId: "r1",
    });

    const before = await call(router.list, undefined, context());
    await call(router.markRead, { agentId: web.id }, context());
    const after = await call(router.list, undefined, context());
    const otherUser = await call(
      router.list,
      undefined,
      context(true, "user-2"),
    );

    expect(before.unread).toEqual([
      expect.objectContaining({
        agentId: web.id,
        text: "Done with the build.",
      }),
    ]);
    expect(after.unread).toEqual([]);
    expect(otherUser.unread.map((item) => item.agentId)).toEqual([web.id]);
    await call(router.archive, { agentId: web.id }, context());
    const archived = await call(
      router.list,
      undefined,
      context(true, "user-2"),
    );
    expect(archived.unread).toEqual([]);
  });

  it("reports each agent's machine and activity", async () => {
    const { cradle } = getContainer();
    const busy = await call(
      router.create,
      { name: "Busy", role: "", instructions: "", tier: "small" },
      context(),
    );
    (cradle.runner as TestLocalRunner).statuses.set(busy.id, {
      state: "on",
      memoryUsedBytes: 512,
      memoryTotalBytes: 2048,
      cpuPercent: 12.5,
    });

    const list = await call(router.list, undefined, context());

    const lead = list.agents.find((agent) => agent.slug === "lead");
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

  it("reports a taken name and refuses to archive a default agent", async () => {
    await call(
      router.create,
      { name: "Twin", role: "", instructions: "", tier: "medium" },
      context(),
    );
    const lead = await rootDefaultAgent(getContainer().cradle);

    await expect(
      call(
        router.create,
        { name: "twin", role: "", instructions: "", tier: "medium" },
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

  it("refuses a caller who is not signed in", async () => {
    await expect(
      call(router.list, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
