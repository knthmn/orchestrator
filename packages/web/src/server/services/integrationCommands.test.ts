import { generateKeyPairSync, randomUUID } from "node:crypto";
import process from "node:process";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  ok as executed,
  err as runnerError,
  ExecutionError,
} from "@earendil-works/pi-durable/env";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import {
  integrationTable,
  integrationCommandGrantTable,
} from "@/server/database/integration.schema";
import { Redactor } from "@/server/secrets/Redactor";
import {
  integrationCredentialContext,
  runIntegrationCommand,
} from "@/server/services/integrationCommands";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  startFakeEndpoint,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

const context = BACKGROUND_CONTEXT;
const token = "synthetic-command-only";

describe("integration commands", () => {
  const { getContainer } = useTestDependencies();

  const processes: ReturnType<typeof newAgentProcess>[] = [];
  function processCradle() {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  }
  afterEach(async () => {
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  it("inherits command grants only for the effective connection and rechecks them before running", async () => {
    const cradle = processCradle();
    await rootDefaultAgent(cradle);
    const root = await cradle.scopes.root();
    const ancestor = (
      await cradle.scopes.create({
        name: "Granted command tree",
        parentId: root.id,
      })
    )._unsafeUnwrap();
    const parent = (
      await cradle.scopes.create({
        name: "Intermediate command scope",
        parentId: ancestor.id,
      })
    )._unsafeUnwrap();
    const child = (
      await cradle.scopes.create({ name: "Command scope", parentId: parent.id })
    )._unsafeUnwrap();
    const agent = (
      await cradle.agents.create({
        name: "Command agent",
        scopeId: child.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "Command fixture",
      scopeId: root.id,
      kind: "github",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
    });
    const grant = async (scopeId: string) =>
      cradle.database
        .insert(integrationCommandGrantTable)
        .values({ integrationId: connectionId, scopeId });
    const revoke = async () =>
      cradle.database
        .delete(integrationCommandGrantTable)
        .where(eq(integrationCommandGrantTable.integrationId, connectionId));
    const env = cradle.runner.env(agent.id, "/work");
    const launch = vi
      .spyOn(env, "exec")
      .mockResolvedValue(executed({ exitCode: 0 }));
    const original = cradle.integrations.credential.bind(cradle.integrations);
    const credential = vi.spyOn(cradle.integrations, "credential");
    const run = (
      args = ["pr", "list"],
      id: string = connectionId,
      client: "gh" | "git" = "gh",
    ) =>
      runIntegrationCommand(
        cradle,
        agent.id,
        client,
        {
          connectionId: id,
          repository: "example/repo",
          args,
          ...(client === "git" ? { cwd: "/work/project" } : {}),
        },
        env,
        context,
      );
    const inspect = async () => {
      const result = (
        await runIntegrationCommand(cradle, agent.id, "gh", {}, env, context)
      )._unsafeUnwrap();
      if (typeof result !== "string")
        throw new Error("Expected discovery response");
      return JSON.parse(result) as {
        connectionId: string;
        commandAccess: boolean;
      };
    };
    expect(await inspect()).toMatchObject({
      connectionId,
      commandAccess: false,
    });
    expect((await run()).isErr()).toBe(true);
    await grant(ancestor.id);
    expect(await inspect()).toMatchObject({
      connectionId,
      commandAccess: true,
    });
    expect((await run(["invalid\0arg"])).isErr()).toBe(true);
    expect((await run(undefined, randomUUID())).isErr()).toBe(true);
    expect(
      (
        await runIntegrationCommand(cradle, undefined, "gh", {}, env, context)
      ).isErr(),
    ).toBe(true);
    for (const binding of [
      { scopeId: parent.id },
      { scopeId: child.id, agentId: agent.id },
    ]) {
      const shadowId = randomUUID();
      await cradle.database.insert(integrationTable).values({
        id: shadowId,
        ...binding,
        kind: "github",
        name: "Overriding connection",
        authMode: "token",
        credentialCiphertext: cradle.secretCipher.encrypt(
          token,
          integrationCredentialContext(shadowId),
        ),
      });
      expect((await run()).isErr()).toBe(true);
      expect((await run(undefined, shadowId)).isErr()).toBe(true);
      expect((await run(undefined, connectionId, "git")).isErr()).toBe(true);
      expect((await run(undefined, shadowId, "git")).isErr()).toBe(true);
      expect(await inspect()).toMatchObject({
        connectionId: shadowId,
        commandAccess: false,
      });
      await cradle.database
        .delete(integrationTable)
        .where(eq(integrationTable.id, shadowId));
    }
    const sibling = (
      await cradle.scopes.create({
        name: "Other command scope",
        parentId: root.id,
      })
    )._unsafeUnwrap();
    await cradle.database
      .update(agentTable)
      .set({ scopeId: sibling.id })
      .where(eq(agentTable.id, agent.id));
    expect(await inspect()).toMatchObject({
      connectionId,
      commandAccess: false,
    });
    expect((await run()).isErr()).toBe(true);
    await cradle.database
      .update(agentTable)
      .set({ scopeId: child.id, archivedAt: new Date() })
      .where(eq(agentTable.id, agent.id));
    expect((await run()).isErr()).toBe(true);
    await cradle.database
      .update(agentTable)
      .set({ archivedAt: null })
      .where(eq(agentTable.id, agent.id));
    expect(credential).not.toHaveBeenCalled();
    expect((await run()).isOk()).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[1]).toMatchObject({
      inheritEnv: false,
      env: {
        GH_TOKEN: token,
        GH_HOST: "github.com",
        ORCHESTRATOR_GIT_REPOSITORY: "example/repo",
        GIT_CONFIG_VALUE_0: "",
      },
    });
    expect(
      launch.mock.calls[0]?.[1]?.env?.["ORCHESTRATOR_GIT_TOKEN"] === token,
    ).toBe(true);
    expect(launch.mock.calls[0]?.[0]).toEqual(["/usr/bin/gh", "pr", "list"]);
    expect(launch.mock.calls[0]?.[1]).toMatchObject({
      cwd: env.cwd,
      env: { GH_REPO: "example/repo" },
    });
    expect(
      (await run(["status", "--porcelain"], connectionId, "git")).isOk(),
    ).toBe(true);
    expect(launch.mock.calls[1]?.[0]).toEqual([
      "/usr/bin/git",
      "status",
      "--porcelain",
    ]);
    const gitOptions = launch.mock.calls[1]?.[1];
    expect(gitOptions?.cwd).toBe("/work/project");
    expect(gitOptions?.env?.["ORCHESTRATOR_GIT_TOKEN"] === token).toBe(true);
    expect(gitOptions?.env?.["GH_TOKEN"]).toBeUndefined();
    const home = gitOptions?.env?.["HOME"];
    expect(home).toBeDefined();
    if (home)
      expect(await env.exists(home, context)).toMatchObject({
        ok: true,
        value: false,
      });
    credential.mockImplementationOnce(async (row) => {
      await revoke();
      return original(row);
    });
    expect((await run()).isErr()).toBe(true);
    expect((await run()).isErr()).toBe(true);
    expect((await run([], connectionId, "git")).isErr()).toBe(true);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(await inspect()).toMatchObject({
      connectionId,
      commandAccess: false,
    });
    await grant(parent.id);
    const proposal = {
      integrationId: connectionId,
      kind: "github",
      scopeId: root.id,
      includeDescendants: true,
      commandGrants: [
        { scopeId: parent.id, includeDescendants: false },
        { scopeId: child.id, includeDescendants: false },
      ],
    };
    const inherited = { scopeId: parent.id, includeDescendants: true };
    const direct = { scopeId: child.id, includeDescendants: false };
    const adding = (
      await cradle.integrations.previewAccess({
        ...proposal,
        commandGrants: [inherited, direct],
      })
    )._unsafeUnwrap();
    expect(adding.commandRetainedScopeIds).toEqual([child.id]);
    expect(adding.commandGainedScopeIds).toEqual([]);
    await grant(child.id);
    const removing = (
      await cradle.integrations.previewAccess({
        ...proposal,
        commandGrants: [inherited],
      })
    )._unsafeUnwrap();
    expect(removing.commandRetainedScopeIds).toEqual([child.id]);
    expect(removing.commandLostScopeIds).toEqual([]);
    const narrow = (
      await cradle.integrations.previewAccess(proposal)
    )._unsafeUnwrap();
    expect(narrow.commandRetainedScopeIds.toSorted()).toEqual(
      [parent.id, child.id].toSorted(),
    );
    expect(narrow.commandLostScopeIds).not.toContain(child.id);
    (
      await cradle.integrations.update(connectionId, {
        ...proposal,
        expectedAccessRevision: narrow.revision,
      })
    )._unsafeUnwrap();
    const clients = ["gh", "git"] as const;
    const read = (client: (typeof clients)[number]) =>
      run(client === "gh" ? ["pr", "list"] : ["status"], connectionId, client);
    for (const client of clients)
      expect((await read(client)).isOk()).toBe(true);
    expect(launch).toHaveBeenCalledTimes(4);
    await cradle.database
      .delete(integrationCommandGrantTable)
      .where(
        and(
          eq(integrationCommandGrantTable.integrationId, connectionId),
          eq(integrationCommandGrantTable.scopeId, child.id),
        ),
      );
    expect(await inspect()).toMatchObject({
      connectionId,
      commandAccess: false,
    });
    credential.mockClear();
    for (const client of clients)
      expect((await read(client)).isErr()).toBe(true);
    expect(credential).not.toHaveBeenCalled();
    const setParentReach = (includeDescendants: boolean) =>
      cradle.database
        .update(integrationCommandGrantTable)
        .set({ includeDescendants })
        .where(
          and(
            eq(integrationCommandGrantTable.integrationId, connectionId),
            eq(integrationCommandGrantTable.scopeId, parent.id),
          ),
        );
    const createTempDir = env.createTempDir.bind(env);
    const prepare = vi.spyOn(env, "createTempDir");
    for (const client of clients) {
      await setParentReach(true);
      prepare.mockImplementationOnce(async (...args) => {
        await setParentReach(false);
        return createTempDir(...args);
      });
      credential.mockClear();
      expect((await read(client)).isErr()).toBe(true);
      expect(credential).not.toHaveBeenCalled();
      await setParentReach(true);
      credential.mockImplementationOnce(async (row) => {
        const issued = await original(row);
        await setParentReach(false);
        return issued;
      });
      expect((await read(client)).isErr()).toBe(true);
      expect(credential).toHaveBeenCalledTimes(1);
      expect(launch).toHaveBeenCalledTimes(4);
    }
    prepare.mockRestore();
    await grant(child.id);
    const local = { ...proposal, includeDescendants: false };
    const inactive = (
      await cradle.integrations.previewAccess(local)
    )._unsafeUnwrap();
    expect(inactive.commandLostScopeIds).toContain(child.id);
    (
      await cradle.integrations.update(connectionId, {
        ...local,
        expectedAccessRevision: inactive.revision,
      })
    )._unsafeUnwrap();
    credential.mockClear();
    for (const client of clients)
      expect((await read(client)).isErr()).toBe(true);
    expect(credential).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(4);
    const restore = (
      await cradle.integrations.previewAccess(proposal)
    )._unsafeUnwrap();
    expect(restore.commandGainedScopeIds).toContain(child.id);
    expect(restore.gainedScopeIds).toContain(child.id);
    credential.mockRestore();
  });

  async function githubRunnerFixture(name: string) {
    const cradle = processCradle();
    const root = await cradle.scopes.root();
    const agent = (
      await cradle.agents.create({
        name,
        role: "",
        instructions: "",
        scopeId: root.id,
      })
    )._unsafeUnwrap();
    const id = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id,
      agentId: agent.id,
      scopeId: root.id,
      kind: "github",
      name: "Output fixture",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(id),
      ),
    });
    await cradle.database
      .insert(integrationCommandGrantTable)
      .values({ integrationId: id, scopeId: root.id });
    const env = cradle.runner.env(agent.id, "/work");
    return { cradle, agent, id, env };
  }

  it("distinguishes GitHub command timeouts from launch failures without exposing runner details", async () => {
    const { cradle, agent, id, env } =
      await githubRunnerFixture("Timed out client");
    const exec = vi.spyOn(env, "exec");
    for (const client of ["git", "gh"] as const) {
      const run = () =>
        runIntegrationCommand(
          cradle,
          agent.id,
          client,
          {
            connectionId: id,
            repository: "example/repo",
            cwd: "/work",
            args: [],
          },
          env,
          context,
        );
      exec.mockResolvedValueOnce(
        runnerError(new ExecutionError("timeout", token)),
      );
      const timeout = (await run())._unsafeUnwrapErr();
      expect(timeout).toContain("Check the remote state before retrying.");
      expect(timeout.includes(token)).toBe(false);
      exec.mockResolvedValueOnce(
        runnerError(new ExecutionError("spawn_error", token)),
      );
      expect((await run())._unsafeUnwrapErr()).toBe(
        "The integration client could not run. Check it is installed in your machine.",
      );
    }
  });

  it("reports truncated output across streams even when the client exits successfully", async () => {
    const { cradle, agent, id, env } =
      await githubRunnerFixture("Output fixture");
    const prefix = "x".repeat(49_995);
    const audit = vi.spyOn(cradle.logger, "info");
    let status = 0;
    const secretPart = token.slice(0, 10);
    vi.spyOn(env, "exec").mockImplementation((_argv, options) => {
      options?.onOutput?.(prefix + secretPart, context, { stream: "stdout" });
      options?.onOutput?.("diagnostic:" + secretPart, context, {
        stream: "stderr",
      });
      options?.onOutput?.(token.slice(10), context, { stream: "stdout" });
      options?.onOutput?.(token.slice(10), context, { stream: "stderr" });
      return Promise.resolve(executed({ exitCode: status }));
    });
    const run = async () => {
      const output = (
        await runIntegrationCommand(
          cradle,
          agent.id,
          "gh",
          {
            connectionId: id,
            repository: "example/repo",
            args: ["arbitrary", "operation"],
          },
          env,
          context,
        )
      )._unsafeUnwrap();
      if (typeof output === "string")
        throw new Error("Expected a command result");
      return output;
    };
    try {
      for (const code of [0, 7]) {
        status = code;
        const { stdout, stderr, exitCode } = await run();
        expect(exitCode).toBe(code);
        expect(stdout.startsWith("Output truncated at 50,000 characters")).toBe(
          true,
        );
        expect(
          stdout.includes(secretPart.slice(0, 5)) ||
            stdout.includes("diagnostic"),
        ).toBe(false);
        expect(stderr === "diagnostic:[secret connection credential]").toBe(
          true,
        );
        expect(audit.mock.lastCall?.[0]).toMatchObject({
          outcome: code === 0 ? "succeeded" : "failed",
        });
      }
      const redact = vi
        .spyOn(Redactor.prototype, "stream")
        .mockImplementationOnce(() => ({
          push() {
            throw new Error(token);
          },
          flush() {},
        }));
      try {
        const fallback = await run();
        expect(fallback.exitCode).toBe(7);
        expect(
          fallback.stdout ===
            "Output withheld because credential redaction failed.",
        ).toBe(true);
        expect(JSON.stringify(fallback).includes(token)).toBe(false);
      } finally {
        redact.mockRestore();
      }
    } finally {
      audit.mockRestore();
    }
  });

  it("mints fresh per-repository App credentials for both clients and never reuses one after grant removal", async () => {
    const cradle = processCradle();
    const agent = await rootDefaultAgent(cradle);
    const connectionId = randomUUID();
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const value = JSON.stringify({
      appId: "1",
      installationId: "7",
      privateKey: privateKey.export({ type: "pkcs1", format: "pem" }),
    });
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "App fixture",
      scopeId: agent.scopeId,
      agentId: agent.id,
      kind: "github",
      authMode: "github_app",
      credentialCiphertext: cradle.secretCipher.encrypt(
        value,
        integrationCredentialContext(connectionId),
      ),
    });
    await cradle.database
      .insert(integrationCommandGrantTable)
      .values({ integrationId: connectionId, scopeId: agent.scopeId });
    const credential = vi.spyOn(cradle.integrations, "credential");
    const active = new Set<string>();
    const provider = vi.fn(
      (url: string | URL | Request, init?: RequestInit) => {
        const path = new URL(url instanceof Request ? url.url : url).pathname;
        if (path === "/repos/example/repo/installation")
          return Promise.resolve(Response.json({ id: 7 }));
        if (
          path === "/app/installations/7/access_tokens" &&
          init?.method === "POST"
        ) {
          active.add(token);
          return Promise.resolve(
            Response.json({
              token,
              expires_at: "2030-01-01T09:00:00Z",
              repositories: [{ full_name: "example/repo" }],
              permissions: { issues: "write", metadata: "read" },
            }),
          );
        }
        const presented =
          new Headers(init?.headers)
            .get("authorization")
            ?.slice("Bearer ".length) ?? "";
        if (!active.has(presented))
          return Promise.resolve(new Response(null, { status: 401 }));
        if (path === "/installation/token" && init?.method === "DELETE")
          active.delete(presented);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    );
    cradle.integrations.fetch = provider;
    const env = cradle.runner.env(agent.id, "/work");
    const launch = vi
      .spyOn(env, "exec")
      .mockResolvedValue(executed({ exitCode: 0 }));
    const run = (client: "gh" | "git") =>
      runIntegrationCommand(
        cradle,
        agent.id,
        client,
        { connectionId, repository: "example/repo", args: [], cwd: "/work" },
        env,
        context,
      );
    expect((await run("gh")).isOk()).toBe(true);
    expect((await run("git")).isOk()).toBe(true);
    const mints = provider.mock.calls.filter(
      ([, init]) => init?.method === "POST",
    );
    expect(mints.length).toBe(2);
    expect(
      mints.every(
        ([, init]) => init?.body === JSON.stringify({ repositories: ["repo"] }),
      ),
    ).toBe(true);
    const issued = launch.mock.calls[0]?.[1]?.env?.["GH_TOKEN"];
    expect(issued === token).toBe(true);
    const headers = { authorization: `Bearer ${issued ?? ""}` };
    await cradle.database
      .delete(integrationCommandGrantTable)
      .where(eq(integrationCommandGrantTable.integrationId, connectionId));
    const before = provider.mock.calls.length;
    expect((await run("gh")).isErr()).toBe(true);
    expect((await run("git")).isErr()).toBe(true);
    expect(provider.mock.calls.length).toBe(before);
    expect(launch.mock.calls.length).toBe(2);
    expect(credential.mock.calls.length).toBe(0);
    const resource = "https://api.github.com/repos/example/repo/issues";
    expect((await provider(resource, { headers })).status).toBe(204);
    expect(
      (
        await provider("https://api.github.com/installation/token", {
          headers,
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect((await provider(resource, { headers })).status).toBe(401);
  });

  it("sends the Notion client only its process token, never through the model transcript or audit", async () => {
    const cradle = processCradle();
    const agent = await rootDefaultAgent(cradle);
    const connectionId = randomUUID();
    const page = randomUUID();
    const endpoint = await startFakeEndpoint({
      answer: (body) =>
        chatMessages(body).at(-1)?.role === "tool"
          ? "Done"
          : {
              toolCalls: [
                {
                  name: "notion_command",
                  arguments: { connectionId, args: ["pages", "get", page] },
                },
              ],
            },
    });
    const audit = vi.spyOn(cradle.logger, "info");
    const localEnv = cradle.runner.env(agent.id, "/work");
    const launch = vi
      .spyOn(localEnv, "exec")
      .mockImplementation((_argv, options) => {
        options?.onOutput?.("Page title", context, { stream: "stdout" });
        return Promise.resolve(executed({ exitCode: 0 }));
      });
    const run = vi.spyOn(cradle.runner, "env").mockReturnValue(localEnv);
    try {
      await useEndpointAsPool(cradle, endpoint);
      await cradle.database.insert(integrationTable).values({
        id: connectionId,
        name: "Notion fixture",
        scopeId: agent.scopeId,
        kind: "notion",
        authMode: "token",
        credentialCiphertext: cradle.secretCipher.encrypt(
          token,
          integrationCredentialContext(connectionId),
        ),
      });
      await cradle.database
        .insert(integrationCommandGrantTable)
        .values({ integrationId: connectionId, scopeId: agent.scopeId });
      await cradle.desks.applySettings(agent);
      const sent = (
        await cradle.desks.send(agent.id, {
          content: "Read the fixture",
          requestId: randomUUID(),
          from: { type: "user", name: "Ann", userId: "user-1" },
        })
      )._unsafeUnwrap();
      (await cradle.desks.settled(agent.id, sent.submissionId))._unsafeUnwrap();
      expect(lastToolResult(endpoint.bodies.at(-1))).toContain("Page title");
      expect(launch.mock.calls[0]?.[0]).toEqual([
        "/usr/local/bin/ntn",
        "pages",
        "get",
        page,
        "--json",
      ]);
      expect(launch.mock.calls[0]?.[1]?.env?.["NOTION_API_TOKEN"]).toBe(token);
      expect(launch.mock.calls[0]?.[1]?.env?.["GH_TOKEN"]).toBeUndefined();
      expect(JSON.stringify(endpoint.bodies)).not.toContain(token);
      const events = audit.mock.calls.filter((args) =>
        args.includes("Integration command request"),
      );
      expect(events).toHaveLength(2);
      expect(JSON.stringify(events)).not.toContain(page);
      expect(JSON.stringify(events)).not.toContain(token);
    } finally {
      run.mockRestore();
      audit.mockRestore();
      await endpoint.close();
    }
  });
  it("runs glab and GitLab Git only under a grant for the effective GitLab connection", async () => {
    const cradle = processCradle();
    const agent = await rootDefaultAgent(cradle);
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "GitLab fixture",
      scopeId: agent.scopeId,
      kind: "gitlab",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
    });
    const env = cradle.runner.env(agent.id, "/work");
    const launch = vi
      .spyOn(env, "exec")
      .mockImplementation((_argv, options) => {
        options?.onOutput?.(`leaked ${token}`, context, { stream: "stdout" });
        return Promise.resolve(executed({ exitCode: 0 }));
      });
    const credential = vi.spyOn(cradle.integrations, "credential");
    const glab = () =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "glab",
        { connectionId, repository: "acme/widgets", args: ["mr", "list"] },
        env,
        context,
      );
    const git = () =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "gitlab_git",
        { connectionId, cwd: "/work/widgets", args: ["fetch"] },
        env,
        context,
      );
    const discovery = (
      await runIntegrationCommand(cradle, agent.id, "glab", {}, env, context)
    )._unsafeUnwrap();
    if (typeof discovery !== "string") throw new Error("Expected discovery");
    expect(JSON.parse(discovery)).toMatchObject({
      connectionId,
      commandAccess: false,
    });
    expect((await glab()).isErr()).toBe(true);
    expect((await git()).isErr()).toBe(true);
    expect(
      (
        await runIntegrationCommand(
          cradle,
          agent.id,
          "gh",
          { connectionId, repository: "acme/widgets", args: [] },
          env,
          context,
        )
      ).isErr(),
    ).toBe(true);
    expect(credential).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    await cradle.database
      .insert(integrationCommandGrantTable)
      .values({ integrationId: connectionId, scopeId: agent.scopeId });
    const listed = (await glab())._unsafeUnwrap();
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(launch.mock.calls[0]?.[0]).toEqual(["/usr/bin/glab", "mr", "list"]);
    const glabEnv = launch.mock.calls[0]?.[1]?.env ?? {};
    expect(glabEnv["GITLAB_TOKEN"] === token).toBe(true);
    expect(glabEnv).toMatchObject({
      GITLAB_HOST: "gitlab.com",
      GITLAB_REPO: "acme/widgets",
      GLAB_CONFIG_DIR: glabEnv["HOME"],
    });
    expect(glabEnv["GH_TOKEN"]).toBeUndefined();
    expect((await git()).isOk()).toBe(true);
    const gitOptions = launch.mock.calls[1]?.[1];
    expect(gitOptions?.cwd).toBe("/work/widgets");
    expect(gitOptions?.env?.["ORCHESTRATOR_GIT_TOKEN"] === token).toBe(true);
    expect(gitOptions?.env?.["GITLAB_TOKEN"]).toBeUndefined();
    await cradle.database
      .delete(integrationCommandGrantTable)
      .where(eq(integrationCommandGrantTable.integrationId, connectionId));
    expect((await glab()).isErr()).toBe(true);
    expect(launch).toHaveBeenCalledTimes(2);
  });
  it("keeps ordinary client failures and later plain commands free of connection credentials", async () => {
    const cradle = processCradle();
    const root = await cradle.scopes.root();
    const agent = (
      await cradle.agents.create({
        scopeId: root.id,
        name: "Command failure fixture",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const appToken = randomUUID(),
      pat = randomUUID(),
      notionToken = randomUUID(),
      webhook = randomUUID();
    const pem = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    }).privateKey.export({ type: "pkcs1", format: "pem" });
    const app = JSON.stringify({
      appId: "1",
      installationId: "7",
      privateKey: pem,
    });
    const markers = [
      pat,
      notionToken,
      appToken,
      webhook,
      pem.split("\n")[1] ?? pem,
    ];
    const githubId = randomUUID(),
      notionId = randomUUID();
    for (const [id, kind, value] of [
      [githubId, "github", pat],
      [notionId, "notion", notionToken],
    ] as const) {
      await cradle.database.insert(integrationTable).values({
        id,
        scopeId: root.id,
        agentId: agent.id,
        kind,
        name: "Failure fixture",
        authMode: "token",
        credentialCiphertext: cradle.secretCipher.encrypt(
          value,
          integrationCredentialContext(id),
        ),
        signingCiphertext: cradle.secretCipher.encrypt(
          webhook,
          `${id}:signing`,
        ),
      });
      await cradle.database
        .insert(integrationCommandGrantTable)
        .values({ integrationId: id, scopeId: root.id });
    }
    cradle.integrations.fetch = (_url, init) =>
      Promise.resolve(
        Response.json(
          init?.method === "GET"
            ? { id: 7 }
            : {
                token: appToken,
                expires_at: "2030-01-01T09:00:00Z",
                permissions: { contents: "read", metadata: "read" },
                repositories: [{ full_name: "example/repo" }],
              },
        ),
      );
    const githubCall = {
      name: "github_gh",
      arguments: {
        connectionId: githubId,
        repository: "example/repo",
        args: ["release", "list"],
      },
    };
    let call: FakeToolCall = githubCall;
    const endpoint = await startFakeEndpoint({
      answer: (body) =>
        chatMessages(body).at(-1)?.role === "tool"
          ? "Done"
          : { toolCalls: [call] },
    });
    const audit = vi.spyOn(cradle.logger, "info");
    const env = cradle.runner.env(agent.id, "/work");
    const exec = env.exec.bind(env);
    let expectedToken = pat;
    const isolated: boolean[] = [];
    vi.stubEnv("GH_TOKEN", undefined);
    vi.stubEnv("NOTION_API_TOKEN", undefined);
    const client = vi
      .spyOn(env, "exec")
      .mockImplementation((argv, options, ctx) => {
        if (
          !Array.isArray(argv) ||
          !["/usr/bin/gh", "/usr/local/bin/ntn"].includes(String(argv[0]))
        )
          return exec(argv, options, ctx);
        const variables = Object.values(options?.env ?? {});
        isolated.push(
          markers.every((marker) =>
            marker === expectedToken
              ? variables.includes(marker)
              : !variables.some((value) => value.includes(marker)),
          ),
        );
        const variable =
          argv[0] === "/usr/bin/gh" ? "GH_TOKEN" : "NOTION_API_TOKEN";
        return exec(
          [
            process.execPath,
            "-e",
            `if (!process.env.${variable}) process.exit(2);process.stderr.write('Provider rejected the request');process.exit(1);`,
          ],
          options,
          ctx,
        );
      });
    const runner = vi.spyOn(cradle.runner, "env").mockReturnValue(env);
    const ask = async () => {
      const sent = (
        await cradle.desks.send(agent.id, {
          content: "Read a fixture",
          requestId: randomUUID(),
          from: { type: "user", userId: "user-1", name: "Ann" },
        })
      )._unsafeUnwrap();
      (await cradle.desks.settled(agent.id, sent.submissionId))._unsafeUnwrap();
      return lastToolResult(endpoint.bodies.at(-1)) ?? "";
    };
    try {
      await useEndpointAsPool(cradle, endpoint);
      await cradle.desks.applySettings(agent);
      const results = [await ask()];
      call = {
        name: "notion_command",
        arguments: {
          connectionId: notionId,
          args: ["pages", "get", randomUUID()],
        },
      };
      expectedToken = notionToken;
      results.push(await ask());
      call = githubCall;
      expectedToken = appToken;
      await cradle.database
        .update(integrationTable)
        .set({
          authMode: "github_app",
          credentialCiphertext: cradle.secretCipher.encrypt(
            app,
            integrationCredentialContext(githubId),
          ),
        })
        .where(eq(integrationTable.id, githubId));
      results.push(await ask());
      expect(
        results.every((result) =>
          result.includes("Provider rejected the request"),
        ),
      ).toBe(true);
      expect(results[1]?.includes("Client exited with status 1")).toBe(true);
      expect(isolated).toEqual([true, true, true]);
      const plain = await env.exec(
        [
          process.execPath,
          "-e",
          "process.exit(Number('GH_TOKEN' in process.env || 'NOTION_API_TOKEN' in process.env))",
        ],
        undefined,
        context,
      );
      expect(plain.ok && plain.value.exitCode === 0).toBe(true);
      const events = audit.mock.calls.filter((args) =>
        args.includes("Integration command request"),
      );
      expect(
        events.filter((args) =>
          JSON.stringify(args).includes('"outcome":"failed"'),
        ).length,
      ).toBe(3);
      const surfaces = [
        JSON.stringify(endpoint.bodies),
        JSON.stringify(events),
        ...results,
      ];
      expect(
        markers.every((marker) =>
          surfaces.every((surface) => !surface.includes(marker)),
        ),
      ).toBe(true);
    } finally {
      runner.mockRestore();
      client.mockRestore();
      audit.mockRestore();
      vi.unstubAllEnvs();
      await endpoint.close();
    }
  });

  it("sends Plane command requests from the server to the connection's instance only under a grant", async () => {
    const cradle = processCradle();
    const agent = await rootDefaultAgent(cradle);
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "Plane fixture",
      scopeId: agent.scopeId,
      kind: "plane",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
      config: {
        workspace: [
          {
            values: { url: "https://plane.example.com", slug: "acme" },
            labels: { url: "https://plane.example.com", slug: "acme" },
          },
        ],
      },
    });
    const requests: { url: string; method: string; key: string | null }[] = [];
    cradle.integrations.fetch = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          url: input instanceof Request ? input.url : input.toString(),
          method: init?.method ?? "GET",
          key: new Headers(init?.headers).get("x-api-key"),
        });
        return Promise.resolve(Response.json({ token, id: "me" }));
      },
    );
    const run = (args: string[]) =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "plane",
        { connectionId, args },
        undefined,
        context,
      );
    expect((await run(["api", "v1/users/me/"])).isErr()).toBe(true);
    await cradle.database
      .insert(integrationCommandGrantTable)
      .values({ integrationId: connectionId, scopeId: agent.scopeId });
    for (const args of [
      ["api", "v2/users/me/"],
      ["api", "v1/../admin/"],
      ["api", "https://evil.example/api/v1/x/"],
      ["api", "v1/users/me/", "-d", "[1]"],
      ["pages", "get", "x"],
    ])
      expect((await run(args)).isErr()).toBe(true);
    expect(requests).toEqual([]);
    const output = (
      await run([
        "api",
        "v1/workspaces/acme/projects/",
        "-X",
        "POST",
        "-d",
        '{"name":"Web"}',
      ])
    )._unsafeUnwrap();
    expect(requests).toEqual([
      {
        url: "https://plane.example.com/api/v1/workspaces/acme/projects/",
        method: "POST",
        key: token,
      },
    ]);
    expect(output).toContain('"status": 200');
    expect(output).not.toContain(token);
  });
});
