import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ok as executed } from "@earendil-works/pi-durable/env";
import { asValue } from "awilix";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { integrationTable } from "@/server/database/integration.schema";
import { fakeKind } from "@/server/integrations/testFakeKind";
import { chooseConnection } from "@/server/services/connectionChoice";
import {
  integrationCredentialContext,
  runIntegrationCommand,
} from "@/server/services/integrationCommands";
import { newAgentProcess } from "@/server/testAgents";
import { useTestDependencies } from "@/server/testUtils";

const person = { kind: "person", id: "user-1", name: "Ann" } as const;

describe("chooseConnection", () => {
  const first = { id: "1f0c3e7a-0000-4000-8000-000000000001", name: "GitHub" };
  const second = {
    id: "2f0c3e7a-0000-4000-8000-000000000002",
    name: "GitHub (releases)",
  };

  it("uses the sole eligible connection without a choice", () => {
    expect(chooseConnection([first], undefined, "GitHub")._unsafeUnwrap()).toBe(
      first,
    );
  });

  it("refuses when no connection is eligible", () => {
    expect(
      chooseConnection([], undefined, "GitHub")._unsafeUnwrapErr(),
    ).toMatch(/^No GitHub connection is granted to you or your scope\./);
  });

  it("requires a choice among several and lists them", () => {
    expect(
      chooseConnection([first, second], undefined, "GitHub")._unsafeUnwrapErr(),
    ).toBe(
      `Several GitHub connections are available. Pass connection as one of: GitHub (${first.id}), GitHub (releases) (${second.id}). Use list_connections to see them.`,
    );
  });

  it("matches an ID or a name ignoring case", () => {
    expect(
      chooseConnection([first, second], second.id, "GitHub")._unsafeUnwrap(),
    ).toBe(second);
    expect(
      chooseConnection(
        [first, second],
        " github (RELEASES) ",
        "GitHub",
      )._unsafeUnwrap(),
    ).toBe(second);
  });

  it("never falls back when the choice is not eligible", () => {
    expect(
      chooseConnection([first], "Other", "GitHub")._unsafeUnwrapErr(),
    ).toBe(
      `No GitHub connection named or with ID Other is available to you. Pass connection as one of: GitHub (${first.id}).`,
    );
  });

  it("names a connection that lacks command access", () => {
    expect(
      chooseConnection([first], "github (releases)", "GitHub", [
        first,
        second,
      ])._unsafeUnwrapErr(),
    ).toMatch(
      /^GitHub \(releases\) is not granted to you with command access\./,
    );
    expect(
      chooseConnection([], undefined, "GitHub", [second])._unsafeUnwrapErr(),
    ).toMatch(/^No GitHub connection grants you command access\./);
  });

  it("refuses an empty choice instead of using the sole connection", () => {
    expect(chooseConnection([first], " ", "GitHub")._unsafeUnwrapErr()).toMatch(
      /^connection is empty/,
    );
  });

  it("reads a UUID only as an ID, never as a name", () => {
    const impostor = { ...first, name: second.id };
    expect(
      chooseConnection([impostor], second.id, "GitHub", [
        impostor,
        second,
      ])._unsafeUnwrapErr(),
    ).toMatch(
      /^GitHub \(releases\) is not granted to you with command access\./,
    );
    expect(
      chooseConnection(
        [first],
        first.id.toUpperCase(),
        "GitHub",
      )._unsafeUnwrap(),
    ).toBe(first);
  });

  it("treats a name shared by several connections as ambiguous", () => {
    const twin = { ...second, name: "github" };
    expect(
      chooseConnection([first, twin], "GITHUB", "GitHub")._unsafeUnwrapErr(),
    ).toMatch(/^Several GitHub connections are named GITHUB\./);
  });
});

describe("multiple connections per service", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];

  afterEach(async () => {
    await Promise.all(processes.splice(0).map((process) => process.close()));
  });

  function newProcess(): Cradle {
    const process = newAgentProcess(getContainer().cradle, {
      integrationKinds: asValue([
        fakeKind,
        ...getContainer().cradle.integrationKinds,
      ]),
    });
    processes.push(process);
    return process.cradle;
  }

  async function setup(cradle: Cradle) {
    const scope = (
      await cradle.scopes.create({ name: `Team ${randomUUID()}` }, person)
    )._unsafeUnwrap();
    const agent = (
      await cradle.agents.create({
        name: `Agent ${randomUUID()}`,
        role: "",
        instructions: "",
        scopeId: scope.id,
      })
    )._unsafeUnwrap();
    return { scope, agent };
  }

  async function connection(
    cradle: Cradle,
    scopeId: string,
    kind: string,
    name?: string,
    agentId?: string,
  ) {
    const created = (
      await cradle.integrations.create({
        kind,
        ...(name === undefined ? {} : { name }),
        credentialValue: `token-${randomUUID()}`,
      })
    )._unsafeUnwrap();
    (
      await cradle.integrations.grant(
        created.id,
        [
          agentId === undefined
            ? { kind: "scope", id: scopeId }
            : { kind: "agent", id: agentId },
        ],
        "native",
        person,
      )
    )._unsafeUnwrap();
    return created;
  }

  it("holds several connections of a service with unique names", async () => {
    const cradle = newProcess();
    const { scope } = await setup(cradle);
    const first = await connection(cradle, scope.id, "fake");
    const second = await connection(cradle, scope.id, "fake");
    expect([first.name, second.name]).toEqual(["Fake", "Fake 2"]);
    expect(
      (
        await cradle.integrations.create({
          kind: "fake",
          name: "fake 2",
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
    expect(
      (
        await cradle.integrations.update(second.id, { name: "FAKE" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
  });

  it("chooses the connection of a native tool call and never falls back", async () => {
    const cradle = newProcess();
    const { scope, agent } = await setup(cradle);
    const posted: string[] = [];
    cradle.integrations.fetch = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) => {
        posted.push(new Headers(init?.headers).get("authorization") ?? "");
        return Promise.resolve(Response.json({ id: "post-1" }));
      },
    );
    const call = (args: Record<string, unknown>) =>
      cradle.integrations.callTool(agent, "fake", "post", {
        object: "post-1",
        body: "Hi",
        ...args,
      });
    expect((await call({}))._unsafeUnwrapErr()).toMatch(
      /^No Fake connection is granted to you or your scope\./,
    );
    const first = await connection(cradle, scope.id, "fake", "Main");
    (await call({}))._unsafeUnwrap();
    expect(posted).toHaveLength(1);
    const own = await connection(cradle, scope.id, "fake", "Mine", agent.id);
    expect((await call({}))._unsafeUnwrapErr()).toBe(
      `Several Fake connections are available. Pass connection as one of: Main (${first.id}), Mine (${own.id}). Use list_connections to see them.`,
    );
    expect((await call({ connection: "Other" }))._unsafeUnwrapErr()).toMatch(
      /^No Fake connection named or with ID Other/,
    );
    const ownedBy = await call({ connection: "mine" });
    expect(ownedBy._unsafeUnwrap().owned).toEqual(["post-1"]);
    expect(posted).toHaveLength(2);
    expect(await cradle.integrations.owner(own.id, "post-1")).toMatchObject({
      agentId: agent.id,
    });
    expect(await cradle.integrations.ownedBy(agent)).toEqual([
      expect.objectContaining({ kind: "fake", connection: "Mine" }),
      expect.objectContaining({ kind: "fake", connection: "Main" }),
    ]);
  });

  it("runs a command on the sole granted connection and lists the others", async () => {
    const cradle = newProcess();
    const { scope, agent } = await setup(cradle);
    const add = async (name: string) => {
      const id = randomUUID();
      await cradle.database.insert(integrationTable).values({
        id,
        name,
        kind: "github",
        authMode: "token",
        credentialCiphertext: cradle.secretCipher.encrypt(
          `token-${name}`,
          integrationCredentialContext(id),
        ),
      });
      (
        await cradle.integrations.grant(
          id,
          [{ kind: "scope", id: scope.id }],
          "native",
          person,
        )
      )._unsafeUnwrap();
      return id;
    };
    const main = await add("GitHub");
    const releases = await add("GitHub (releases)");
    const env = cradle.runner.env(agent.id, "/work");
    const sent: (string | null | undefined)[] = [];
    const exec = vi
      .spyOn(env, "exec")
      .mockImplementation(async (_argv, options) => {
        const result = await cradle.runner.placeholders
          .hooks(env.id, pino({ level: "silent" }))
          .onRequest?.(
            new Request("https://api.github.com/user", {
              headers: {
                authorization: `token ${options?.env?.["GH_TOKEN"] ?? ""}`,
              },
            }),
          );
        sent.push(
          result instanceof Request
            ? result.headers.get("authorization")
            : undefined,
        );
        return executed({ exitCode: 0 });
      });
    vi.spyOn(env, "createTempDir").mockResolvedValue(
      executed("/tmp/connection-test"),
    );
    vi.spyOn(env, "remove").mockResolvedValue(executed(undefined));
    const run = (input: Record<string, unknown>) =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "gh",
        input,
        env,
        BACKGROUND_CONTEXT,
      );
    const request = { repository: "example/repo", args: ["pr", "list"] };
    expect((await run(request))._unsafeUnwrapErr()).toMatch(
      /^No GitHub connection grants you command access\./,
    );
    (
      await cradle.integrations.grant(
        releases,
        [{ kind: "scope", id: scope.id }],
        "command",
        person,
      )
    )._unsafeUnwrap();
    const [json, note] = ((await run({}))._unsafeUnwrap() as string).split(
      "\n",
    );
    expect(note).toMatch(/Use list_connections/);
    expect(JSON.parse(json ?? "")).toEqual([
      { connection: "GitHub", id: main, commandAccess: false },
      { connection: "GitHub (releases)", id: releases, commandAccess: true },
    ]);
    (await run(request))._unsafeUnwrap();
    expect(exec).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["token token-GitHub (releases)"]);
    expect(
      (await run({ ...request, connection: "GitHub" }))._unsafeUnwrapErr(),
    ).toMatch(/^GitHub is not granted to you with command access\./);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("chooses the connection of object and settings tools", async () => {
    const cradle = newProcess();
    const { scope, agent } = await setup(cradle);
    const first = await connection(cradle, scope.id, "fake", "Primary");
    const second = await connection(cradle, scope.id, "fake", "Side");
    expect(
      (
        await cradle.integrations.claim(agent, "fake", "post-7")
      )._unsafeUnwrapErr(),
    ).toMatchObject({ type: "CONNECTION_CHOICE" });
    expect(
      (
        await cradle.integrations.claim(agent, "fake", "post-7", second.id)
      )._unsafeUnwrap(),
    ).toMatchObject({ connection: "Side", objectRef: "post-7" });
    expect(await cradle.integrations.owner(first.id, "post-7")).toBeUndefined();
    const other = (
      await cradle.agents.create({
        name: `Peer ${randomUUID()}`,
        role: "",
        instructions: "",
        scopeId: scope.id,
      })
    )._unsafeUnwrap();
    (
      await cradle.integrations.claim(agent, "fake", "post-7", "Primary")
    )._unsafeUnwrap();
    (
      await cradle.integrations.handOver(agent, "fake", "post-7", other, "Side")
    )._unsafeUnwrap();
    expect(await cradle.integrations.owner(second.id, "post-7")).toMatchObject({
      agentId: other.id,
    });
    expect(await cradle.integrations.owner(first.id, "post-7")).toMatchObject({
      agentId: agent.id,
    });
    const own = await connection(
      cradle,
      scope.id,
      "fake",
      "Personal",
      agent.id,
    );
    (
      await cradle.integrations.claim(agent, "fake", "post-8", own.id)
    )._unsafeUnwrap();
    expect(
      (
        await cradle.integrations.handOver(
          agent,
          "fake",
          "post-8",
          other,
          "Personal",
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "OTHER_INTEGRATION" });
    const manager = { ...agent, administrator: true };
    expect(
      (
        await cradle.integrations.readManagerSettings(manager, "fake")
      )._unsafeUnwrapErr(),
    ).toMatchObject({ type: "CONNECTION_CHOICE" });
  });
});
