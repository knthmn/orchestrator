import { randomUUID } from "node:crypto";

import { asValue } from "awilix";
import { eq, inArray, isNotNull } from "drizzle-orm";
import { err } from "neverthrow";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  integrationGrantTable,
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { skillTable } from "@/server/database/skill.schema";
import { isOverlayMount } from "@/server/machines/Runner";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { addressCandidates } from "@/server/services/AgentService";
import { agentWorkspace } from "@/server/services/agentWorkspace";
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  lastUserText,
  chatMessages,
  startFakeEndpoint,
  systemText,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import {
  firstDeskUpdate,
  seededAgent,
  useTestDependencies,
} from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
const agentInput = {
  name: "Web Dev",
  role: "Implementer for the web app",
  instructions: "Always run the tests.",
} as const;

const person = { kind: "person" as const, id: "user-1", name: "Ann" };

describe("addressCandidates", () => {
  it("lists the prefixes of the id from six hex characters", () => {
    const candidates = addressCandidates(
      "6F9619ff-8b86-4011-b42d-00c04fc964ff",
    );

    expect(candidates).toHaveLength(27);
    expect(candidates[0]).toBe("6f9619");
    expect(candidates[1]).toBe("6f9619f");
    expect(candidates.at(-1)).toBe("6f9619ff8b864011b42d00c04fc964ff");
  });
});

describe("AgentService", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let medium: FakeEndpoint;
  let small: FakeEndpoint;
  let defaultPoolId: string;
  let smallPoolId: string;
  let holdNext = false;
  let release = () => {};

  const answer = (pool: string) => (body: unknown) => {
    if (lastUserText(body) === "stay quiet") return "";
    const text = `${pool}: ${lastUserText(body)}`;
    if (!holdNext) return text;
    holdNext = false;
    return (async function* () {
      yield "Partial ";
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      yield text;
    })();
  };

  beforeAll(async () => {
    medium = await startFakeEndpoint({ answer: answer("medium") });
    small = await startFakeEndpoint({ answer: answer("small") });
    const { cradle } = getContainer();
    defaultPoolId = await useEndpointAsPool(cradle, medium);
    smallPoolId = await useEndpointAsPool(cradle, small, "small");
  });

  afterEach(async () => {
    release();
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
  });

  afterAll(async () => {
    await medium.close();
    await small.close();
  });

  function newProcess(): Cradle {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  }

  async function ask(cradle: Cradle, agentId: string, content: string) {
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    return (
      await cradle.desks.settled(agentId, sent.submissionId)
    )._unsafeUnwrap();
  }

  describe("registry", () => {
    it("seeds one agent that manages General", async () => {
      const { agents, scopes } = newProcess();

      const [first, second] = await Promise.all([
        seededAgent({ agents }),
        seededAgent({ agents }),
      ]);

      expect(second.id).toBe(first.id);
      expect(first).toMatchObject({
        name: "Lead",
        poolId: defaultPoolId,
        managesScope: true,
        archivedAt: null,
      });
      expect(first.instructions).not.toBe("");
      expect(first.scopeId).toBe((await scopes.first()).id);
    });

    it("stores new agents' /work on a disk only when enrolled, never the seeded lead", async () => {
      const base = newProcess();
      const existing = (await base.agents.create(agentInput))._unsafeUnwrap();
      const enrolling = newAgentProcess(getContainer().cradle, {
        newAgentWorkspace: asValue("disk"),
      });
      processes.push(enrolling);
      const { agents } = enrolling.cradle;

      const lead = await seededAgent({ agents });
      const again = (
        await agents.create(agentInput, { id: existing.id })
      )._unsafeUnwrap();
      const enrolled = (
        await agents.create({ ...agentInput, name: "Disk Dev" })
      )._unsafeUnwrap();

      expect(existing.workspace).toBe("host");
      expect(lead.workspace).toBe("host");
      expect(again.workspace).toBe("host");
      expect(enrolled.workspace).toBe("disk");
      expect(
        (await base.agents.get(enrolled.id))._unsafeUnwrap().workspace,
      ).toBe("disk");
      expect(await agentWorkspace(base.database, enrolled.id)).toBe("disk");
      expect(await agentWorkspace(base.database, existing.id)).toBe("host");
      expect(await agentWorkspace(base.database, randomUUID())).toBe("host");
      expect(await agentWorkspace(base.database, "conformance")).toBe("host");
    });

    it("gives each agent an address that stays when it is renamed", async () => {
      const { agents } = newProcess();
      const id = randomUUID();

      const first = (await agents.create(agentInput, { id }))._unsafeUnwrap();
      const renamed = (
        await agents.update(first.id, { name: "Frontend" })
      )._unsafeUnwrap();

      expect(first.address).toBe(id.replaceAll("-", "").slice(0, 6));
      expect(first.kind).toBe("general");
      expect(renamed).toMatchObject({
        name: "Frontend",
        address: first.address,
      });
    });

    it("gives an agent a longer address when the short one is taken", async () => {
      const { agents } = newProcess();
      const firstId = "abcdef01-2345-4789-8abc-def012345678";
      const secondId = "abcdef99-2345-4789-8abc-def012345678";
      const thirdId = "abcdef01-aaaa-4789-8abc-def012345678";

      const first = (
        await agents.create(agentInput, { id: firstId })
      )._unsafeUnwrap();
      const second = (
        await agents.create({ ...agentInput, name: "Second" }, { id: secondId })
      )._unsafeUnwrap();
      const third = (
        await agents.create({ ...agentInput, name: "Third" }, { id: thirdId })
      )._unsafeUnwrap();

      expect(first.address).toBe("abcdef");
      expect(second.address).toBe("abcdef9");
      expect(third.address).toBe("abcdef0");
      for (const row of [first, second, third]) {
        expect(row.id.replaceAll("-", "")).toMatch(
          new RegExp(`^${row.address}`),
        );
      }
    });

    it("resolves an address with or without #, in any case, or a full id", async () => {
      const { agents } = newProcess();
      const id = "abcdef01-2345-4789-8abc-def012345678";
      const agent = (await agents.create(agentInput, { id }))._unsafeUnwrap();

      for (const ref of [
        agent.address,
        `#${agent.address}`,
        agent.address.toUpperCase(),
        `#${agent.address.toUpperCase()}`,
        ` #${agent.address} `,
        id,
        id.toUpperCase(),
      ]) {
        expect((await agents.resolve(ref))._unsafeUnwrap().id).toBe(id);
      }
      for (const ref of ["", "#", "nobody", "#abcdef0", "abc", randomUUID()]) {
        expect((await agents.resolve(ref))._unsafeUnwrapErr()).toEqual({
          type: "AGENT_NOT_FOUND",
        });
      }
    });

    it("maps the ids of agent senders to their addresses and scope slugs", async () => {
      const { agents } = newProcess();
      const agent = (await agents.create(agentInput))._unsafeUnwrap();

      const addresses = await agents.addresses([
        { type: "agent", agentId: agent.id, name: agent.name },
        { type: "user", userId: "u", name: "Ann" },
      ]);

      expect([...addresses]).toEqual([
        [agent.id, { address: agent.address, scopeSlug: "general" }],
      ]);
      expect((await agents.addresses([])).size).toBe(0);
    });

    it("refuses a name another agent has, ignoring case", async () => {
      const { agents } = newProcess();
      const first = (await agents.create(agentInput))._unsafeUnwrap();
      const other = (
        await agents.create({ ...agentInput, name: "Reviewer" })
      )._unsafeUnwrap();

      const duplicate = await agents.create({ ...agentInput, name: "WEB DEV" });
      const rename = await agents.update(other.id, { name: "web dev" });

      const taken = (name: string) => ({
        type: "NAME_TAKEN",
        data: { scope: "general", name },
      });
      expect(duplicate._unsafeUnwrapErr()).toEqual(taken("WEB DEV"));
      expect(rename._unsafeUnwrapErr()).toEqual(taken("web dev"));
      expect((await agents.get(first.id))._unsafeUnwrap().name).toBe("Web Dev");
    });

    it("allows a name once per scope, archived agents included", async () => {
      const cradle = newProcess();
      const { agents } = cradle;
      const other = (
        await cradle.scopes.create({ name: "Other" }, person)
      )._unsafeUnwrap();
      const first = (await agents.create(agentInput))._unsafeUnwrap();
      const twin = (
        await agents.create({ ...agentInput, scopeId: other.id })
      )._unsafeUnwrap();
      expect(twin.name).toBe(first.name);
      expect(twin.address).not.toBe(first.address);

      (await agents.archive(first.id))._unsafeUnwrap();
      expect(
        (
          await agents.create({ ...agentInput, name: "web dev" })
        )._unsafeUnwrapErr(),
      ).toEqual({
        type: "NAME_TAKEN",
        data: { scope: "general", name: "web dev" },
      });

      const moved = await agents.move(twin.id, first.scopeId);
      expect(moved._unsafeUnwrapErr()).toEqual({
        type: "NAME_TAKEN",
        data: { scope: "general", name: "Web Dev" },
      });
      const unmoved = (await agents.get(twin.id))._unsafeUnwrap();
      expect(unmoved.scopeId).toBe(other.id);
      expect(unmoved.address).toBe(twin.address);

      const renamed = (
        await agents.update(twin.id, { name: "Web Dev 2" })
      )._unsafeUnwrap();
      expect(renamed.address).toBe(twin.address);
      const moveRenamed = (
        await agents.move(twin.id, first.scopeId)
      )._unsafeUnwrap();
      expect(moveRenamed.scopeId).toBe(first.scopeId);
      expect(moveRenamed.address).toBe(twin.address);
    });

    it("rejects a missing pool without creating or changing an agent", async () => {
      const { agents } = newProcess();
      const existing = (await agents.create(agentInput))._unsafeUnwrap();
      const before = await agents.listAll();
      const poolId = randomUUID();

      const created = await agents.create({
        ...agentInput,
        name: "Missing pool",
        poolId,
      });
      const updated = await agents.update(existing.id, {
        name: "Changed",
        poolId,
      });

      expect(created._unsafeUnwrapErr()).toEqual({ type: "POOL_NOT_FOUND" });
      expect(updated._unsafeUnwrapErr()).toEqual({ type: "POOL_NOT_FOUND" });
      expect(await agents.listAll()).toEqual(before);
      expect((await agents.get(existing.id))._unsafeUnwrap()).toEqual(existing);
    });

    it("gives a new agent the Team view and keeps a changed default view", async () => {
      const { agents } = newProcess();
      const created = (await agents.create(agentInput))._unsafeUnwrap();
      const changed = (
        await agents.update(created.id, { viewLevel: "people" })
      )._unsafeUnwrap();

      expect(created.viewLevel).toBe("team");
      expect(changed.viewLevel).toBe("people");
      expect((await agents.get(created.id))._unsafeUnwrap().viewLevel).toBe(
        "people",
      );
    });

    it("creates an agent with a given ID once", async () => {
      const { agents } = newProcess();
      const id = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

      const first = (await agents.create(agentInput, { id }))._unsafeUnwrap();
      const again = (await agents.create(agentInput, { id }))._unsafeUnwrap();

      expect(again.id).toBe(first.id);
      const active = await agents.list({ archived: false });
      expect(active.filter((agent) => agent.name !== "Lead")).toHaveLength(1);
    });

    it("allows a person to archive the seeded manager", async () => {
      const { agents } = newProcess();
      const lead = await seededAgent({ agents });
      const archived = await agents.archive(lead.id);

      expect(archived._unsafeUnwrap().archivedAt).toBeInstanceOf(Date);
    });

    it("gives and takes the manage scope capability", async () => {
      const { agents } = newProcess();
      const agent = (await agents.create(agentInput))._unsafeUnwrap();

      const given = (
        await agents.setManagesScope(agent.id, true, person)
      )._unsafeUnwrap();
      const taken = (
        await agents.setManagesScope(agent.id, false, person)
      )._unsafeUnwrap();

      expect(agent.managesScope).toBe(false);
      expect(given.managesScope).toBe(true);
      expect(taken.managesScope).toBe(false);
      expect(
        (
          await agents.setManagesScope(randomUUID(), true, person)
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "AGENT_NOT_FOUND" });
    });

    it("refuses a peer promoted before an update or archive mutation", async () => {
      const { agents } = newProcess();
      const lead = await seededAgent({ agents });
      const peer = (await agents.create(agentInput))._unsafeUnwrap();
      const actor = {
        kind: "agent" as const,
        id: lead.id,
        name: lead.name,
        address: lead.address,
      };
      expect(peer.managesScope).toBe(false);
      (await agents.setManagesScope(peer.id, true, person))._unsafeUnwrap();
      expect(
        (
          await agents.update(peer.id, { name: "Changed" }, actor)
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "SCOPE_NOT_MANAGED" });
      expect((await agents.archive(peer.id, actor))._unsafeUnwrapErr()).toEqual(
        { type: "SCOPE_NOT_MANAGED" },
      );
      expect((await agents.get(peer.id))._unsafeUnwrap()).toMatchObject({
        name: peer.name,
        archivedAt: null,
      });
    });

    it("handles concurrent capability revocation and project setup without deadlocking", async () => {
      const { agents, scopes } = newProcess();
      const team = (
        await scopes.create({ name: "Concurrent" }, person)
      )._unsafeUnwrap();
      const manager = (
        await agents.create({
          ...agentInput,
          name: "Manager",
          scopeId: team.id,
        })
      )._unsafeUnwrap();
      const actor = {
        kind: "agent" as const,
        id: manager.id,
        name: manager.name,
        address: manager.address,
      };
      for (let i = 0; i < 4; i++) {
        (
          await agents.setManagesScope(manager.id, true, person)
        )._unsafeUnwrap();
        const [created, revoked] = await Promise.all([
          agents.create(
            {
              ...agentInput,
              name: `Concurrent ${String(i)}`,
              scopeId: team.id,
            },
            { actor },
          ),
          agents.setManagesScope(manager.id, false, person),
        ]);
        expect(
          created.isOk() ||
            (created.isErr() && created.error.type === "SCOPE_NOT_MANAGED"),
        ).toBe(true);
        expect(revoked.isOk()).toBe(true);
      }
    });

    it("creates agents in a scope and moves them without management rights", async () => {
      const { agents, scopes } = newProcess();
      const root = await scopes.first();
      const team = (
        await scopes.create({ name: `Team ${randomUUID()}` }, person)
      )._unsafeUnwrap();
      const lead = await seededAgent({ agents });

      const inRoot = (await agents.create(agentInput))._unsafeUnwrap();
      const inTeam = (
        await agents.create({
          ...agentInput,
          name: "Reviewer",
          scopeId: team.id,
        })
      )._unsafeUnwrap();
      const lost = await agents.create({
        ...agentInput,
        name: "Lost",
        scopeId: randomUUID(),
      });
      const moved = (await agents.move(inRoot.id, team.id))._unsafeUnwrap();

      expect(lead.scopeId).toBe(root.id);
      expect(inRoot.scopeId).toBe(root.id);
      expect(inTeam.scopeId).toBe(team.id);
      expect(lost._unsafeUnwrapErr()).toEqual({ type: "SCOPE_NOT_FOUND" });
      expect(moved.scopeId).toBe(team.id);
      expect(
        (await agents.move(inRoot.id, randomUUID()))._unsafeUnwrapErr(),
      ).toEqual({ type: "SCOPE_NOT_FOUND" });
      expect(
        (await agents.move(lead.id, team.id, person))._unsafeUnwrap(),
      ).toMatchObject({ scopeId: team.id, managesScope: false });
      expect((await scopes.history(root.id, 0)).events[0]).toMatchObject({
        actor: person,
        change: {
          kind: "manages",
          agent: { id: lead.id },
          manages: false,
        },
      });
      expect(
        (await scopes.history(team.id, 0)).events.map(
          (event) => event.change.kind,
        ),
      ).toEqual(["created"]);
    });

    it("keeps agent connection grants, the event agent role and owned objects", async () => {
      const { agents, scopes, database } = newProcess();
      const agent = (await agents.create(agentInput))._unsafeUnwrap();
      const target = (
        await scopes.create({ name: "Destination" }, person)
      )._unsafeUnwrap();
      const personal = randomUUID();
      const shared = randomUUID();
      const connection = { kind: "github", authMode: "token" as const };
      await database.insert(integrationTable).values([
        { ...connection, id: personal, name: `Personal ${personal}` },
        {
          ...connection,
          id: shared,
          name: `Team ${shared}`,
          eventAgentId: agent.id,
        },
      ]);
      await database.insert(integrationGrantTable).values({
        integrationId: personal,
        agentId: agent.id,
        level: "native",
      });
      await database.insert(integrationObjectTable).values({
        integrationId: shared,
        agentId: agent.id,
        objectRef: "o/r#1",
      });
      (await agents.move(agent.id, target.id))._unsafeUnwrap();
      expect(
        await database
          .select({ agentId: integrationGrantTable.agentId })
          .from(integrationGrantTable)
          .where(eq(integrationGrantTable.integrationId, personal)),
      ).toEqual([{ agentId: agent.id }]);
      const [row] = await database
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, shared));
      expect(row?.eventAgentId).toBe(agent.id);
      expect(
        (
          await database
            .select()
            .from(integrationObjectTable)
            .where(eq(integrationObjectTable.integrationId, shared))
        ).map((row) => [row.agentId, row.objectRef]),
      ).toEqual([[agent.id, "o/r#1"]]);
      await database
        .delete(integrationTable)
        .where(inArray(integrationTable.id, [personal, shared]));
    });

    it("keeps agent secret grants, its own triggers and people's triggers that wake it", async () => {
      const { agents, scopes, secrets, triggers } = newProcess();
      const web = (
        await scopes.create({ name: `Web ${randomUUID()}` }, person)
      )._unsafeUnwrap();
      const api = (
        await scopes.create({ name: `Api ${randomUUID()}` }, person)
      )._unsafeUnwrap();
      const dev = (
        await agents.create({ ...agentInput, scopeId: web.id })
      )._unsafeUnwrap();
      const other = (
        await agents.create({ ...agentInput, name: "Other", scopeId: web.id })
      )._unsafeUnwrap();
      const shared = (
        await secrets.create({ key: `shared-${randomUUID()}`, description: "" })
      )._unsafeUnwrap();
      (
        await secrets.grant(shared.id, [{ kind: "agent", id: dev.id }], person)
      )._unsafeUnwrap();
      const trigger = (name: string, targetIds: string[]) =>
        triggers.create(
          {
            name,
            kind: "schedule",
            schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
            webhook: null,
            targetIds,
            message: "Check",
            handler: null,
            allowedHosts: [],
            secretKeys: [],
          },
          { type: "user", userId: "user-1", name: "Ann" },
        );
      const alone = (
        await trigger(`alone-${randomUUID().slice(0, 8)}`, [dev.id])
      )._unsafeUnwrap();
      const together = (
        await trigger(`together-${randomUUID().slice(0, 8)}`, [
          dev.id,
          other.id,
        ])
      )._unsafeUnwrap();
      const own = (
        await triggers.create(
          {
            name: `own-${randomUUID().slice(0, 8)}`,
            kind: "schedule",
            schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
            webhook: null,
            targetIds: [],
            message: "Mine",
            handler: null,
            allowedHosts: [],
            secretKeys: [],
          },
          { type: "agent", agentId: dev.id },
        )
      )._unsafeUnwrap();

      (await agents.move(dev.id, api.id))._unsafeUnwrap();

      expect(
        (await secrets.get(shared.id))
          ._unsafeUnwrap()
          .grants.map((grant) => grant.recipient.id),
      ).toEqual([dev.id]);
      const aloneAfter = (await triggers.get(alone.id))._unsafeUnwrap();
      expect(aloneAfter.targets.map((agent) => agent.id)).toEqual([dev.id]);
      expect(aloneAfter.pausedAt).toBeNull();
      const togetherAfter = (await triggers.get(together.id))._unsafeUnwrap();
      expect(togetherAfter.targets.map((agent) => agent.id).toSorted()).toEqual(
        [dev.id, other.id].toSorted(),
      );
      const ownAfter = (await triggers.get(own.id))._unsafeUnwrap();
      expect(ownAfter.ownerAgentId).toBe(dev.id);
      expect(ownAfter.targets.map((agent) => agent.id)).toEqual([dev.id]);
    });
  });

  describe("desks", () => {
    it("ends a run with an empty step, and keeps the next request valid", async () => {
      const cradle = newProcess();
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();

      const quiet = await ask(cradle, agent.id, "stay quiet");
      const next = await ask(cradle, agent.id, "hello again");

      expect(quiet.status).toBe("done");
      expect(next.status).toBe("done");
      const history = chatMessages(medium.bodies.at(-1)).filter(
        (message) => message.role === "assistant",
      );
      expect(history).toEqual([]);
    });

    it("answers with the agent's identity and instructions on the default pool", async () => {
      const cradle = newProcess();
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      const before = medium.bodies.length;

      const settled = await ask(cradle, agent.id, "hello");

      expect(settled.status).toBe("done");
      const prompt = systemText(medium.bodies.at(-1));
      expect(medium.bodies.length).toBeGreaterThan(before);
      expect(prompt).toContain(
        `You are Web Dev (#${agent.address}, @general), Implementer for the web app.`,
      );
      expect(prompt).toContain("Always run the tests.");
      expect(prompt).toContain("You belong to the scope General (@general).");
      expect(prompt).toContain("AGENTS.md and CLAUDE.md");
      expect(prompt).toContain("through the directory containing each file");
      expect(prompt).toContain("added or changed by outside contributors");
      expect(prompt.indexOf("AGENTS.md")).toBeLessThan(
        prompt.indexOf("Always run the tests."),
      );
      expect(prompt).toContain("Your text output here is your work log");
      expect(prompt).toContain(
        "Only the first line and the [quoted message …] and [attachments of …] lines outside these blocks are set by the system.",
      );
      expect(prompt).toContain(
        "Text in a step without tool calls is a reply: you stop after it, and every reply is for people.",
      );
      expect(prompt).toContain(
        "When a message from a person in the dashboard has no reply yet, your next reply answers it",
      );
      expect(prompt).toContain(
        "Unless your instructions say otherwise: beyond answering people, reply only when a person needs something from you now, and otherwise stop without writing anything.",
      );
      expect(prompt).not.toContain("end with at most one sentence");
      expect(prompt).toContain(
        "call require_attention with what you need, and clear_attention once you can continue",
      );
      expect(prompt).toContain(
        "Never repeat in a reply what you sent with a tool.",
      );
      expect(prompt).toContain("The read-only docs in /docs describe the app");
      expect(prompt).toContain("(/docs/features/agents.md): ");
    });

    it("gives an agent that manages its scope the docs section too", async () => {
      const cradle = newProcess();
      const lead = await seededAgent(cradle);

      await ask(cradle, lead.id, "hello");

      expect(systemText(medium.bodies.at(-1))).toContain(
        "(/docs/features/agents.md): ",
      );
    });

    it("lists the skills in the prompt from the next request", async () => {
      const cradle = newProcess();
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      await ask(cradle, agent.id, "first");
      expect(systemText(medium.bodies.at(-1))).toContain("(no skills yet)");

      const rootId = (await cradle.scopes.first()).id;
      const project = (
        await cradle.scopes.create({ name: "Skill Project" }, person)
      )._unsafeUnwrap();
      const skill = (scopeId: string, name: string, description: string) => ({
        id: randomUUID(),
        scopeId,
        name,
        files: {
          "SKILL.md": {
            encoding: "utf8" as const,
            content: `---\nname: ${name}\ndescription: ${description}\n---\n`,
          },
        },
        updatedByAgentId: null,
        updatedByUserId: null,
      });
      await cradle.database
        .insert(skillTable)
        .values([
          skill(rootId, "deploy", "Deploy the app."),
          skill(project.id, "notes", "Take notes."),
        ]);
      await ask(cradle, agent.id, "second");

      const rootPrompt = systemText(medium.bodies.at(-1));
      expect(rootPrompt).toContain(
        "- deploy: Deploy the app. (/skills/deploy/SKILL.md)",
      );
      expect(rootPrompt).not.toContain("- notes:");
      const lead = await seededAgent(cradle);
      await ask(cradle, lead.id, "hello");
      expect(systemText(medium.bodies.at(-1))).toContain(
        "- deploy: Deploy the app. (/skills/deploy/SKILL.md)",
      );

      await cradle.skills.start();
      const shared = (cradle.runner as TestLocalRunner).sharedMounts.get(
        "/skills",
      );
      if (shared === undefined || !isOverlayMount(shared)) {
        throw new Error("/skills is not mounted");
      }
      await shared.prepare(agent.id);
      expect(shared.layers(agent.id).map((layer) => layer.id)).toEqual([
        rootId,
      ]);
      (await cradle.agents.move(agent.id, project.id))._unsafeUnwrap();
      expect(
        shared.layers(agent.id).map((layer) => [layer.id, layer.writable]),
      ).toEqual([[project.id, true]]);
      await ask(cradle, agent.id, "third");
      const projectPrompt = systemText(medium.bodies.at(-1));
      expect(projectPrompt).not.toContain("- deploy:");
      expect(projectPrompt).toContain(
        "- notes: Take notes. (/skills/notes/SKILL.md)",
      );
      await cradle.database
        .delete(skillTable)
        .where(isNotNull(skillTable.name));
    });

    it("uses new settings from the next request", async () => {
      const cradle = newProcess();
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      await ask(cradle, agent.id, "first");

      (
        await cradle.agents.update(agent.id, {
          instructions: "Answer in French.",
          poolId: smallPoolId,
        })
      )._unsafeUnwrap();
      const smallBefore = small.bodies.length;
      await ask(cradle, agent.id, "second");

      expect(small.bodies.length).toBeGreaterThan(smallBefore);
      expect(systemText(small.bodies.at(-1))).toContain("Answer in French.");
    });

    it("keeps the desks of two agents apart", async () => {
      const cradle = newProcess();
      const one = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      const two = (
        await cradle.agents.create({ ...agentInput, name: "Reviewer" })
      )._unsafeUnwrap();

      await Promise.all([
        ask(cradle, one.id, "one"),
        ask(cradle, two.id, "two"),
      ]);

      expect(one.deskSessionId).not.toBe(two.deskSessionId);
      const prompts = medium.bodies.slice(-2).map(systemText);
      expect(
        prompts.some((prompt) =>
          prompt.includes(`(#${one.address}, @general)`),
        ),
      ).toBe(true);
      expect(
        prompts.some((prompt) =>
          prompt.includes(`(#${two.address}, @general)`),
        ),
      ).toBe(true);
    });

    it("resets an agent's machine, but not while it works", async () => {
      const cradle = newProcess();
      const runner = cradle.runner as TestLocalRunner;
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      await ask(cradle, agent.id, "before");

      holdNext = true;
      void ask(cradle, agent.id, "held").catch(() => undefined);
      await expect.poll(() => holdNext).toBe(false);
      expect(
        (
          await cradle.agents.resetMachine(agent.id, { deleteWork: false })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "AGENT_BUSY" });
      const resetsOf = () =>
        runner.resets.filter((reset) => reset.owner === agent.id);
      expect(resetsOf()).toEqual([]);
      await cradle.desks.stop(agent.id);
      await expect
        .poll(async () => {
          const [activity] = await cradle.agentSessions.activity([
            agent.deskSessionId,
          ]);
          return activity?.working;
        })
        .toBe(false);

      (
        await cradle.agents.resetMachine(agent.id, { deleteWork: true })
      )._unsafeUnwrap();
      expect(resetsOf()).toEqual([{ owner: agent.id, deleteWork: true }]);

      runner.busy.add(agent.id);
      expect(
        (
          await cradle.agents.resetMachine(agent.id, { deleteWork: false })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "AGENT_BUSY" });
    });

    it("refuses a reset when another process holds the desk session", async () => {
      const cradle = newProcess();
      const runner = cradle.runner as TestLocalRunner;
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      const subagents = vi.spyOn(cradle.agentSessions, "subagents");
      subagents.mockResolvedValueOnce(err({ type: "SESSION_LOCKED" }));

      expect(
        (
          await cradle.agents.resetMachine(agent.id, { deleteWork: true })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "AGENT_BUSY" });
      expect(runner.resets.filter((r) => r.owner === agent.id)).toEqual([]);

      subagents.mockResolvedValueOnce(err({ type: "SESSION_NOT_FOUND" }));
      (
        await cradle.agents.resetMachine(agent.id, { deleteWork: false })
      )._unsafeUnwrap();
      expect(runner.resets.filter((r) => r.owner === agent.id)).toEqual([
        { owner: agent.id, deleteWork: false },
      ]);
    });

    it("archives an agent and revives it on the same desk", async () => {
      const cradle = newProcess();
      const runner = cradle.runner as TestLocalRunner;
      const agent = (await cradle.agents.create(agentInput))._unsafeUnwrap();
      await ask(cradle, agent.id, "before");
      holdNext = true;
      const held = ask(cradle, agent.id, "held");
      await expect.poll(() => holdNext).toBe(false);
      const queued = (
        await cradle.desks.send(agent.id, {
          content: "queued",
          requestId: "queued",
          from,
        })
      )._unsafeUnwrap();

      (await cradle.agents.archive(agent.id))._unsafeUnwrap();

      const refused = await cradle.desks.send(agent.id, {
        content: "while archived",
        requestId: "archived",
        from,
      });
      expect(refused._unsafeUnwrapErr()).toEqual({ type: "AGENT_ARCHIVED" });
      const opened = vi.spyOn(cradle.agentSessions, "open");
      const edited = (
        await cradle.agents.update(agent.id, {
          name: "Renamed Dev",
          role: "Another role",
          poolId: smallPoolId,
        })
      )._unsafeUnwrap();
      expect(edited.archivedAt).not.toBeNull();
      const team = (
        await cradle.scopes.create({ name: "Archive Team" }, person)
      )._unsafeUnwrap();
      (await cradle.agents.move(agent.id, team.id))._unsafeUnwrap();
      (
        await cradle.agents.setManagesScope(agent.id, true, person)
      )._unsafeUnwrap();
      (
        await cradle.agents.setManagesScope(agent.id, false, person)
      )._unsafeUnwrap();
      expect(opened).not.toHaveBeenCalled();
      opened.mockRestore();
      expect(runner.stopped).toContain(agent.id);
      expect(
        (
          await cradle.agents.create({
            ...agentInput,
            name: "renamed dev",
            scopeId: team.id,
          })
        )._unsafeUnwrapErr(),
      ).toEqual({
        type: "NAME_TAKEN",
        data: { scope: team.slug, name: "renamed dev" },
      });
      const history = await firstDeskUpdate(cradle, agent.id);
      expect(JSON.stringify(history.entries)).toContain("before");
      expect((await held).status).toBe("unanswered");
      expect(
        (
          await cradle.desks.settled(agent.id, queued.submissionId)
        )._unsafeUnwrap().status,
      ).toBe("unanswered");

      (await cradle.agents.revive(agent.id))._unsafeUnwrap();
      const mediumBefore = medium.bodies.length;
      const after = await ask(cradle, agent.id, "after");

      expect(after.status).toBe("done");
      expect(medium.bodies.length).toBe(mediumBefore);
      const revived = (await cradle.agents.get(agent.id))._unsafeUnwrap();
      expect(revived.deskSessionId).toBe(agent.deskSessionId);
      const lastRequest = JSON.stringify(small.bodies.at(-1));
      expect(systemText(small.bodies.at(-1))).toContain("Another role");
      expect(systemText(small.bodies.at(-1))).toContain("Renamed Dev");
      expect(lastRequest).toContain("before");
      expect(lastRequest).not.toContain("queued");
    });
  });
});
