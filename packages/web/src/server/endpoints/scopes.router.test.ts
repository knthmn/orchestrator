import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { SCOPE_OWNED_OBJECTS_LIMIT } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import { secretTable } from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { agentsRouter } from "@/server/endpoints/agents.router";
import { scopesRouter as router } from "@/server/endpoints/scopes.router";
import { useTestDependencies } from "@/server/testUtils";

describe("scopes router", () => {
  const { getContainer } = useTestDependencies();
  afterEach(async () => {
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  const context = (displayName = "Ann") => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: { id: "user-1", name: displayName, email: "a@x.y" },
                    session: { id: "session-1" },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  const addAgent = async (scopeId: string, name: string) => {
    const id = randomUUID();
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id,
        address: id.replaceAll("-", "").slice(0, 8),
        name,
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId,
      });
    return id;
  };

  it("binds a move to the signed-in reviewer and keeps instructions out of the preview", async () => {
    const { scopes } = getContainer().cradle;
    const root = await scopes.root();
    const project = (
      await scopes.create({ name: "Release", parentId: root.id })
    )._unsafeUnwrap();
    const dest = (
      await scopes.create({ name: "Projects", parentId: root.id })
    )._unsafeUnwrap();
    await scopes.setInstructions(dest.id, "not in preview");
    const input = { scopeId: project.id, parentId: dest.id };
    const preview = await call(router.previewMove, input, context());
    expect(JSON.stringify(preview)).not.toContain("not in preview");
    await call(
      router.move,
      { ...input, review: preview.review, releaseClaims: false },
      context(),
    );
    expect((await scopes.history(project.id, 0)).events).toMatchObject([
      {
        actor: { kind: "person", id: "user-1", name: "Ann" },
        change: { kind: "moved" },
      },
    ]);
  });
  it("records changes made by people with the authenticated actor", async () => {
    const root = await getContainer().cradle.scopes.root();
    const scope = await call(
      router.create,
      { parentId: root.id, name: `History ${randomUUID()}` },
      context(),
    );
    const id = await addAgent(scope.id, `manager-${randomUUID()}`);
    await call(
      router.setDefaultAgent,
      { scopeId: scope.id, agentId: id },
      context(),
    );
    await call(
      agentsRouter.setManagesScope,
      { agentId: id, managesScope: true },
      context(),
    );
    const result = await call(
      router.history,
      { scopeId: scope.id, page: 0 },
      context(),
    );
    expect(result.events).toHaveLength(3);
    expect(result.events.map((event) => event.change.kind)).toEqual([
      "manages",
      "default",
      "created",
    ]);
    expect(
      result.events.every(
        (event) =>
          event.actor.kind === "person" &&
          event.actor.id === "user-1" &&
          event.actor.name === "Ann",
      ),
    ).toBe(true);
  });

  it("uses the account email when a person has no display name", async () => {
    const root = await getContainer().cradle.scopes.root();
    const scope = await call(
      router.create,
      { parentId: root.id, name: `Unnamed ${randomUUID()}` },
      context(""),
    );
    const result = await call(
      router.history,
      { scopeId: scope.id, page: 0 },
      context(),
    );
    expect(result.events[0]?.actor).toEqual({
      kind: "person",
      id: "user-1",
      name: "a@x.y",
    });
  });

  it("counts what each scope holds", async () => {
    const { database, scopes } = getContainer().cradle;
    const root = await scopes.root();
    const project = await call(
      router.create,
      { parentId: root.id, name: `Project ${randomUUID()}` },
      context(),
    );
    const dev = await addAgent(project.id, `dev-${randomUUID()}`);
    const trigger = (name: string, extra: object = {}) => ({
      id: randomUUID(),
      scopeId: project.id,
      name,
      kind: "schedule" as const,
      allowedHosts: [],
      createdBy: { type: "user" as const, userId: "user-1", name: "Ann" },
      failing: false,
      ...extra,
    });
    const integration = randomUUID();
    await database.insert(integrationTable).values([
      {
        id: integration,
        scopeId: project.id,
        kind: "github",
        name: "Github",
        authMode: "token",
      },
      {
        id: randomUUID(),
        scopeId: project.id,
        kind: "notion",
        name: "Notion",
        authMode: "token",
        agentId: dev,
      },
    ]);
    await database
      .insert(triggerTable)
      .values([
        trigger(`live-${randomUUID()}`),
        trigger(`gone-${randomUUID()}`, { deletedAt: new Date() }),
        trigger(`inbound-${randomUUID()}`, { integrationId: integration }),
      ]);
    await database.insert(secretTable).values([
      { id: randomUUID(), scopeId: project.id, key: "a", description: "" },
      { id: randomUUID(), scopeId: project.id, key: "b", description: "" },
    ]);
    await database.insert(memoryEntryTable).values([
      { id: randomUUID(), scopeId: project.id, category: "fact", content: "x" },
      { id: randomUUID(), scopeId: project.id, category: "fact", content: "y" },
      { id: randomUUID(), scopeId: root.id, category: "lesson", content: "z" },
    ]);

    const { scopes: contents } = await call(router.contents, {}, context());
    expect(contents.find((item) => item.scopeId === project.id)).toEqual({
      scopeId: project.id,
      agents: 1,
      secrets: 2,
      skills: 0,
      triggers: 1,
      integrations: 1,
      memory: { preference: 0, convention: 0, lesson: 0, fact: 2 },
    });
    expect(
      contents.find((item) => item.scopeId === root.id)?.memory.lesson,
    ).toBe(1);
  });

  it("lists the objects owned by agents of a scope, newest first, capped per kind", async () => {
    const { database, scopes } = getContainer().cradle;
    const root = await scopes.root();
    const project = await call(
      router.create,
      { parentId: root.id, name: `Project ${randomUUID()}` },
      context(),
    );
    const inside = await addAgent(project.id, `inside-${randomUUID()}`);
    const outside = await addAgent(root.id, `outside-${randomUUID()}`);
    const github = randomUUID();
    const notion = randomUUID();
    const personal = randomUUID();
    await database.insert(integrationTable).values([
      {
        id: github,
        scopeId: root.id,
        kind: "github",
        name: "Github",
        authMode: "token",
      },
      {
        id: notion,
        scopeId: root.id,
        kind: "notion",
        name: "Notion",
        authMode: "token",
      },
      {
        id: personal,
        scopeId: root.id,
        kind: "slack",
        name: "Slack",
        authMode: "token",
        agentId: inside,
      },
    ]);
    const start = Date.UTC(2026, 0, 1);
    await database.insert(integrationObjectTable).values([
      ...Array.from({ length: SCOPE_OWNED_OBJECTS_LIMIT + 2 }, (_, index) => ({
        integrationId: github,
        objectRef: `o/r#${String(index)}`,
        agentId: inside,
        ownedAt: new Date(start + index * 1000),
      })),
      {
        integrationId: notion,
        objectRef: "page:1",
        agentId: inside,
        ownedAt: new Date(start - 1000),
      },
      {
        integrationId: personal,
        objectRef: "C1",
        agentId: inside,
        ownedAt: new Date(start),
      },
      {
        integrationId: notion,
        objectRef: "page:2",
        agentId: outside,
        ownedAt: new Date(start),
      },
    ]);

    const owned = await call(
      router.ownedObjects,
      { scopeId: project.id },
      context(),
    );
    expect(owned.totals.toSorted((a, b) => b.total - a.total)).toEqual([
      { integrationId: github, total: SCOPE_OWNED_OBJECTS_LIMIT + 2 },
      { integrationId: notion, total: 1 },
    ]);
    expect(owned.objects).toHaveLength(SCOPE_OWNED_OBJECTS_LIMIT + 1);
    expect(owned.objects[0]?.objectRef).toBe(
      `o/r#${String(SCOPE_OWNED_OBJECTS_LIMIT + 1)}`,
    );
    expect(owned.objects.at(-1)).toMatchObject({
      integrationId: notion,
      kind: "notion",
      objectRef: "page:1",
      agentId: inside,
    });
  });

  it("saves trimmed instructions and refuses more than 4000 characters", async () => {
    const root = await getContainer().cradle.scopes.root();
    const saved = await call(
      router.setInstructions,
      { scopeId: root.id, instructions: "  Be brief.  " },
      context(),
    );
    expect(saved.instructions).toBe("Be brief.");
    await expect(
      call(
        router.setInstructions,
        { scopeId: root.id, instructions: "x".repeat(4001) },
        context(),
      ),
    ).rejects.toThrow();
    const listed = await call(router.list, {}, context());
    expect(
      listed.scopes.find((scope) => scope.id === root.id)?.instructions,
    ).toBe("Be brief.");
  });

  it("refuses owned objects of an unknown scope", async () => {
    await expect(
      call(router.ownedObjects, { scopeId: randomUUID() }, context()),
    ).rejects.toMatchObject({ code: "SCOPE_NOT_FOUND" });
  });
});
