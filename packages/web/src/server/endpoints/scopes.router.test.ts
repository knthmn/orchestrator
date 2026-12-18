import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { SCOPE_OWNED_OBJECTS_LIMIT } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  integrationGrantTable,
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { secretGrantTable, secretTable } from "@/server/database/secret.schema";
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

  it("records changes made by people with the authenticated actor", async () => {
    const scope = await call(
      router.create,
      { name: `History ${randomUUID()}` },
      context(),
    );
    const id = await addAgent(scope.id, `manager-${randomUUID()}`);
    await call(
      router.setTrustPolicy,
      { scopeId: scope.id, trustPolicy: "  Verify senders.  " },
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
    expect(result.events[1]?.change).toMatchObject({
      previous: "",
      current: "Verify senders.",
    });
    expect(result.events.map((event) => event.change.kind)).toEqual([
      "manages",
      "trust_policy",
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
    const scope = await call(
      router.create,
      { name: `Unnamed ${randomUUID()}` },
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
    const root = await scopes.first();
    const project = await call(
      router.create,
      { name: `Project ${randomUUID()}` },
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
    const personal = randomUUID();
    await database.insert(integrationTable).values([
      {
        id: integration,
        kind: "github",
        name: `Github ${integration}`,
        authMode: "token",
      },
      {
        id: personal,
        kind: "notion",
        name: `Notion ${personal}`,
        authMode: "token",
      },
    ]);
    await database.insert(integrationGrantTable).values([
      { integrationId: integration, scopeId: project.id, level: "native" },
      { integrationId: personal, agentId: dev, level: "native" },
      { integrationId: personal, scopeId: root.id, level: "native" },
    ]);
    await database
      .insert(triggerTable)
      .values([
        trigger(`live-${randomUUID()}`),
        trigger(`gone-${randomUUID()}`, { deletedAt: new Date() }),
        trigger(`inbound-${randomUUID()}`, { integrationId: integration }),
      ]);
    const secretIds = [randomUUID(), randomUUID()];
    await database.insert(secretTable).values([
      { id: secretIds[0] ?? "", key: `a-${randomUUID()}`, description: "" },
      { id: secretIds[1] ?? "", key: `b-${randomUUID()}`, description: "" },
    ]);
    await database.insert(secretGrantTable).values(
      secretIds.map((secretId) => ({
        secretId,
        scopeId: project.id,
        grantedBy: { kind: "person" as const, id: "user-1", name: "Ann" },
      })),
    );

    const { scopes: contents } = await call(router.contents, {}, context());
    expect(contents.find((item) => item.scopeId === project.id)).toEqual({
      scopeId: project.id,
      agents: 1,
      secrets: 2,
      skills: 0,
      triggers: 1,
      integrations: 1,
    });
    expect(contents.find((item) => item.scopeId === root.id)?.secrets).toBe(0);
    expect(
      contents.find((item) => item.scopeId === root.id)?.integrations,
    ).toBe(1);
  });

  it("lists the objects owned by agents of a scope, newest first, capped per kind", async () => {
    const { database, scopes } = getContainer().cradle;
    const root = await scopes.first();
    const project = await call(
      router.create,
      { name: `Project ${randomUUID()}` },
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
        kind: "github",
        name: `Github ${github}`,
        authMode: "token",
      },
      {
        id: notion,
        kind: "notion",
        name: `Notion ${notion}`,
        authMode: "token",
      },
      {
        id: personal,
        kind: "slack",
        name: `Slack ${personal}`,
        authMode: "token",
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
    expect(owned.totals).toHaveLength(3);
    expect(owned.totals).toEqual(
      expect.arrayContaining([
        { integrationId: github, total: SCOPE_OWNED_OBJECTS_LIMIT + 2 },
        { integrationId: notion, total: 1 },
        { integrationId: personal, total: 1 },
      ]),
    );
    expect(owned.objects).toHaveLength(SCOPE_OWNED_OBJECTS_LIMIT + 2);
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
    const root = await getContainer().cradle.scopes.first();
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

  it("saves organization instructions independently of scope instructions", async () => {
    const saved = await call(
      router.setOrganizationInstructions,
      { instructions: "  Always verify.  " },
      context(),
    );
    expect(saved.instructions).toBe("Always verify.");
    expect(await call(router.organization, {}, context())).toEqual(saved);
  });
  it("refuses owned objects of an unknown scope", async () => {
    await expect(
      call(router.ownedObjects, { scopeId: randomUUID() }, context()),
    ).rejects.toMatchObject({ code: "SCOPE_NOT_FOUND" });
  });
});
