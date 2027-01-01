import { generateKeyPairSync, randomUUID } from "node:crypto";
import process from "node:process";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  ok as executed,
  err as runnerError,
  ExecutionError,
  FileError,
} from "@earendil-works/pi-durable/env";
import { asValue } from "awilix";
import { and, eq } from "drizzle-orm";
import { err } from "neverthrow";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import type { Drizzle } from "@/server/database/database";
import {
  integrationGrantTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { MachineWaitError } from "@/server/machines/MachineCapacity";
import type { PlaceholderRegistry } from "@/server/machines/placeholders";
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
import { seededAgent, useTestDependencies } from "@/server/testUtils";

const context = BACKGROUND_CONTEXT;
const token = "synthetic-command-only";
const PLACEHOLDER = /^ORCHESTRATOR_PLACEHOLDER_[0-9a-f]{48}$/;

async function substituted(
  runner: { placeholders: PlaceholderRegistry },
  envId: string,
  url: string,
  value: string | undefined,
  header = "authorization",
) {
  const request = new Request(url, { headers: { [header]: value ?? "" } });
  const result = await runner.placeholders
    .hooks(envId, pino({ level: "silent" }))
    .onRequest?.(request);
  if (result instanceof Response) return result.status;
  return result instanceof Request ? result.headers.get(header) : undefined;
}

async function grantNative(
  database: Drizzle,
  integrationId: string,
  recipient: { agentId: string } | { scopeId: string },
) {
  await database
    .insert(integrationGrantTable)
    .values({ integrationId, ...recipient, level: "native" });
}

async function grantCommand(
  database: Drizzle,
  integrationId: string,
  scopeId: string,
) {
  await database
    .delete(integrationGrantTable)
    .where(
      and(
        eq(integrationGrantTable.integrationId, integrationId),
        eq(integrationGrantTable.scopeId, scopeId),
      ),
    );
  await database
    .insert(integrationGrantTable)
    .values({ integrationId, scopeId, level: "command" });
}

async function revokeCommand(database: Drizzle, integrationId: string) {
  await database
    .update(integrationGrantTable)
    .set({ level: "native" })
    .where(eq(integrationGrantTable.integrationId, integrationId));
}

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

  it("uses command grants only for the effective connection and rechecks them before running", async () => {
    const cradle = processCradle();
    await seededAgent(cradle);
    const local = (
      await cradle.scopes.create(
        { name: "Command scope" },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const agent = (
      await cradle.agents.create({
        name: "Command agent",
        scopeId: local.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "Command fixture",
      kind: "github",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
    });
    await grantNative(cradle.database, connectionId, { scopeId: local.id });
    const grant = async (scopeId: string) =>
      grantCommand(cradle.database, connectionId, scopeId);
    const revoke = async () => revokeCommand(cradle.database, connectionId);
    const env = cradle.runner.env(agent.id, "/work");
    const seen: (string | number | null | undefined)[] = [];
    const launch = vi
      .spyOn(env, "exec")
      .mockImplementation(async (_argv, options) => {
        seen.push(
          await substituted(
            cradle.runner,
            env.id,
            "https://api.github.com/user",
            `token ${options?.env?.["GH_TOKEN"] ?? options?.env?.["ORCHESTRATOR_GIT_TOKEN"] ?? ""}`,
          ),
        );
        return executed({ exitCode: 0 });
      });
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
          connection: id,
          repository: "example/repo",
          args,
          ...(client === "git" ? { cwd: "/work/project" } : {}),
        },
        env,
        context,
      );
    const inspect = async (id: string = connectionId) => {
      const result = (
        await runIntegrationCommand(cradle, agent.id, "gh", {}, env, context)
      )._unsafeUnwrap();
      if (typeof result !== "string")
        throw new Error("Expected discovery response");
      const [json, note] = result.split("\n");
      expect(note).toMatch(/Use list_connections/);
      return (
        JSON.parse(json ?? "") as { id: string; commandAccess: boolean }[]
      ).find((row) => row.id === id);
    };
    expect(await inspect()).toMatchObject({
      id: connectionId,
      commandAccess: false,
    });
    expect((await run()).isErr()).toBe(true);
    await grant(local.id);
    expect(await inspect()).toMatchObject({
      id: connectionId,
      commandAccess: true,
    });
    expect((await run(["invalid\0arg"])).isErr()).toBe(true);
    expect((await run(undefined, randomUUID())).isErr()).toBe(true);
    expect(
      (
        await runIntegrationCommand(cradle, undefined, "gh", {}, env, context)
      ).isErr(),
    ).toBe(true);
    const shadowId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: shadowId,
      kind: "github",
      name: "Overriding connection",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(shadowId),
      ),
    });
    await grantNative(cradle.database, shadowId, { agentId: agent.id });
    expect((await run(undefined, shadowId)).isErr()).toBe(true);
    expect((await run(undefined, shadowId, "git")).isErr()).toBe(true);
    expect(await inspect(shadowId)).toMatchObject({
      id: shadowId,
      commandAccess: false,
    });
    await cradle.database
      .delete(integrationTable)
      .where(eq(integrationTable.id, shadowId));
    const sibling = (
      await cradle.scopes.create(
        {
          name: "Other command scope",
        },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    await cradle.database
      .update(agentTable)
      .set({ scopeId: sibling.id })
      .where(eq(agentTable.id, agent.id));
    expect(
      (
        await runIntegrationCommand(cradle, agent.id, "gh", {}, env, context)
      )._unsafeUnwrap(),
    ).toMatch(/Use list_connections/);
    expect((await run()).isErr()).toBe(true);
    await cradle.database
      .update(agentTable)
      .set({ scopeId: local.id, archivedAt: new Date() })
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
        GH_TOKEN: expect.stringMatching(PLACEHOLDER) as unknown,
        GH_HOST: "github.com",
        GH_TELEMETRY: "false",
        GH_NO_UPDATE_NOTIFIER: "1",
        GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
        PATH: "/opt/integrations/bin:/usr/local/bin:/usr/bin:/bin",
        ORCHESTRATOR_GIT_REPOSITORY: "example/repo",
        GIT_CONFIG_VALUE_0: "",
      },
    });
    expect(launch.mock.calls[0]?.[1]?.env?.["ORCHESTRATOR_GIT_TOKEN"]).toBe(
      launch.mock.calls[0]?.[1]?.env?.["GH_TOKEN"],
    );
    expect(JSON.stringify(launch.mock.calls[0]?.[1]?.env)).not.toContain(token);
    expect(seen[0]).toBe(`token ${token}`);
    expect(
      await substituted(
        cradle.runner,
        env.id,
        "https://api.github.com/user",
        `token ${launch.mock.calls[0]?.[1]?.env?.["GH_TOKEN"] ?? ""}`,
      ),
    ).toBe(403);
    expect(launch.mock.calls[0]?.[0]).toEqual([
      "/opt/integrations/bin/gh",
      "pr",
      "list",
    ]);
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
    expect(gitOptions?.env?.["ORCHESTRATOR_GIT_TOKEN"]).toMatch(PLACEHOLDER);
    expect(seen[1]).toBe(`token ${token}`);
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
      id: connectionId,
      commandAccess: false,
    });
    credential.mockRestore();
  });

  async function githubRunnerFixture(name: string) {
    const cradle = processCradle();
    const root = await cradle.scopes.first();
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
      kind: "github",
      name,
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(id),
      ),
    });
    await grantCommand(cradle.database, id, root.id);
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
            connection: id,
            repository: "example/repo",
            cwd: "/work",
            args: [],
          },
          env,
          context,
        );
      const wait = new MachineWaitError(
        "no machine slot. Coordinate by message.",
      );
      vi.spyOn(env, "createTempDir").mockResolvedValueOnce(
        runnerError(new FileError("unknown", wait.message, undefined, wait)),
      );
      expect((await run())._unsafeUnwrapErr()).toBe(wait.message);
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
            connection: id,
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
    const agent = await seededAgent(cradle);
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
      kind: "github",
      authMode: "github_app",
      credentialCiphertext: cradle.secretCipher.encrypt(
        value,
        integrationCredentialContext(connectionId),
      ),
    });
    await grantCommand(cradle.database, connectionId, agent.scopeId);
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
        {
          connection: connectionId,
          repository: "example/repo",
          args: [],
          cwd: "/work",
        },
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
    expect(launch.mock.calls[0]?.[1]?.env?.["GH_TOKEN"]).toMatch(PLACEHOLDER);
    const headers = { authorization: `Bearer ${token}` };
    await revokeCommand(cradle.database, connectionId);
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
    const agent = await seededAgent(cradle);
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
                  arguments: {
                    connection: connectionId,
                    args: ["pages", "get", page],
                  },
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
        kind: "notion",
        authMode: "token",
        credentialCiphertext: cradle.secretCipher.encrypt(
          token,
          integrationCredentialContext(connectionId),
        ),
      });
      await grantCommand(cradle.database, connectionId, agent.scopeId);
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
        "/opt/integrations/bin/ntn",
        "pages",
        "get",
        page,
        "--json",
      ]);
      expect(launch.mock.calls[0]?.[1]?.env?.["NOTION_API_TOKEN"]).toMatch(
        PLACEHOLDER,
      );
      expect(launch.mock.calls[0]?.[1]?.env).toMatchObject({
        NOTION_API_VERSION: "2025-09-03",
        PATH: "/opt/integrations/bin:/usr/local/bin:/usr/bin:/bin",
      });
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
    const agent = await seededAgent(cradle);
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "GitLab fixture",
      kind: "gitlab",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
    });
    await grantNative(cradle.database, connectionId, {
      scopeId: agent.scopeId,
    });
    const env = cradle.runner.env(agent.id, "/work");
    let revokeDuringRun = false;
    const afterRevoke: (string | number | null | undefined)[] = [];
    const launch = vi
      .spyOn(env, "exec")
      .mockImplementation(async (_argv, options) => {
        options?.onOutput?.(`leaked ${token}`, context, { stream: "stdout" });
        if (revokeDuringRun) {
          await revokeCommand(cradle.database, connectionId);
          afterRevoke.push(
            await substituted(
              cradle.runner,
              env.id,
              "https://gitlab.com/api/v4/user",
              options?.env?.["GITLAB_TOKEN"],
              "private-token",
            ),
          );
        }
        return executed({ exitCode: 0 });
      });
    const credential = vi.spyOn(cradle.integrations, "credential");
    const glab = () =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "glab",
        {
          connection: connectionId,
          repository: "acme/widgets",
          args: ["mr", "list"],
        },
        env,
        context,
      );
    const git = () =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "gitlab_git",
        { connection: connectionId, cwd: "/work/widgets", args: ["fetch"] },
        env,
        context,
      );
    const discovery = (
      await runIntegrationCommand(cradle, agent.id, "glab", {}, env, context)
    )._unsafeUnwrap();
    if (typeof discovery !== "string") throw new Error("Expected discovery");
    expect(JSON.parse(discovery.split("\n")[0] ?? "")).toEqual([
      expect.objectContaining({ id: connectionId, commandAccess: false }),
    ]);
    expect((await glab()).isErr()).toBe(true);
    expect((await git()).isErr()).toBe(true);
    expect(
      (
        await runIntegrationCommand(
          cradle,
          agent.id,
          "gh",
          { connection: connectionId, repository: "acme/widgets", args: [] },
          env,
          context,
        )
      ).isErr(),
    ).toBe(true);
    expect(credential).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    await grantCommand(cradle.database, connectionId, agent.scopeId);
    const listed = (await glab())._unsafeUnwrap();
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(launch.mock.calls[0]?.[0]).toEqual([
      "/opt/integrations/bin/glab",
      "mr",
      "list",
    ]);
    const glabEnv = launch.mock.calls[0]?.[1]?.env ?? {};
    expect(glabEnv["GITLAB_TOKEN"]).toMatch(PLACEHOLDER);
    expect(JSON.stringify(glabEnv)).not.toContain(token);
    expect(glabEnv).toMatchObject({
      GITLAB_HOST: "gitlab.com",
      GITLAB_REPO: "acme/widgets",
      GLAB_CONFIG_DIR: glabEnv["HOME"],
    });
    expect(glabEnv["GH_TOKEN"]).toBeUndefined();
    expect((await git()).isOk()).toBe(true);
    const gitOptions = launch.mock.calls[1]?.[1];
    expect(gitOptions?.cwd).toBe("/work/widgets");
    expect(gitOptions?.env?.["ORCHESTRATOR_GIT_TOKEN"]).toMatch(PLACEHOLDER);
    expect(gitOptions?.env?.["GITLAB_TOKEN"]).toBeUndefined();
    revokeDuringRun = true;
    expect((await glab()).isOk()).toBe(true);
    expect(afterRevoke).toEqual([403]);
    expect((await glab()).isErr()).toBe(true);
    expect(launch).toHaveBeenCalledTimes(3);
  });
  it("binds each GitLab connection's credential to its own host", async () => {
    const cradle = processCradle();
    const agent = await seededAgent(cradle);
    const hosted = { id: randomUUID(), token: "glpat-hosted-fixture" };
    const own = { id: randomUUID(), token: "glpat-own-fixture" };
    for (const [connection, config] of [
      [hosted, {}],
      [
        own,
        {
          instance: [
            {
              values: { url: "https://gitlab.example.com" },
              labels: { url: "https://gitlab.example.com" },
            },
          ],
        },
      ],
    ] as const) {
      await cradle.database.insert(integrationTable).values({
        id: connection.id,
        name: `GitLab ${connection.id.slice(0, 8)}`,
        kind: "gitlab",
        authMode: "token",
        config,
        credentialCiphertext: cradle.secretCipher.encrypt(
          connection.token,
          integrationCredentialContext(connection.id),
        ),
      });
      await grantNative(cradle.database, connection.id, {
        scopeId: agent.scopeId,
      });
      await grantCommand(cradle.database, connection.id, agent.scopeId);
    }
    const env = cradle.runner.env(agent.id, "/work");
    const seen: Record<string, unknown>[] = [];
    vi.spyOn(env, "exec").mockImplementation(async (_argv, options) => {
      const vars = options?.env ?? {};
      const placeholder = vars["ORCHESTRATOR_GIT_TOKEN"];
      const basic = (value: string | undefined) =>
        `Basic ${Buffer.from(`oauth2:${value ?? ""}`).toString("base64")}`;
      const decoded = async (url: string) => {
        const result = await substituted(
          cradle.runner,
          env.id,
          url,
          basic(placeholder),
        );
        return typeof result === "string" && result.startsWith("Basic ")
          ? Buffer.from(result.slice(6), "base64").toString("utf8")
          : result;
      };
      seen.push({
        host: vars["ORCHESTRATOR_GIT_HOST"],
        glabHost: vars["GITLAB_HOST"],
        own: await decoded(
          "https://gitlab.example.com/acme/widgets.git/info/refs",
        ),
        hosted: await decoded("https://gitlab.com/acme/widgets.git/info/refs"),
        other: await decoded("https://other.example.com/acme/widgets.git"),
        port: await decoded("https://gitlab.example.com:8443/acme/widgets.git"),
      });
      return executed({ exitCode: 0 });
    });
    const git = (connection: string) =>
      runIntegrationCommand(
        cradle,
        agent.id,
        "gitlab_git",
        { connection, cwd: "/work/widgets", args: ["fetch"] },
        env,
        context,
      );
    const discovery = (
      await runIntegrationCommand(cradle, agent.id, "glab", {}, env, context)
    )._unsafeUnwrap();
    if (typeof discovery !== "string") throw new Error("Expected discovery");
    expect(JSON.parse(discovery.split("\n")[0] ?? "")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: own.id, host: "gitlab.example.com" }),
        expect.objectContaining({ id: hosted.id, host: "gitlab.com" }),
      ]),
    );
    expect((await git(own.id)).isOk()).toBe(true);
    expect((await git(hosted.id)).isOk()).toBe(true);
    expect(
      (
        await runIntegrationCommand(
          cradle,
          agent.id,
          "glab",
          { connection: own.id, args: ["mr", "list"] },
          env,
          context,
        )
      ).isOk(),
    ).toBe(true);
    expect(seen[0]).toEqual({
      host: "gitlab.example.com",
      glabHost: undefined,
      own: `oauth2:${own.token}`,
      hosted: null,
      other: null,
      port: null,
    });
    expect(seen[1]).toEqual({
      host: "gitlab.com",
      glabHost: undefined,
      own: null,
      hosted: `oauth2:${hosted.token}`,
      other: null,
      port: null,
    });
    expect(seen[2]).toMatchObject({ glabHost: "gitlab.example.com" });
  });
  it("keeps ordinary client failures and later plain commands free of connection credentials", async () => {
    const cradle = processCradle();
    const root = await cradle.scopes.first();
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
        kind,
        name: `Failure fixture ${kind}`,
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
      await grantCommand(cradle.database, id, root.id);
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
        connection: githubId,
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
    const pending: boolean[] = [];
    vi.stubEnv("GH_TOKEN", undefined);
    vi.stubEnv("NOTION_API_TOKEN", undefined);
    const client = vi
      .spyOn(env, "exec")
      .mockImplementation(async (argv, options, ctx) => {
        if (
          !Array.isArray(argv) ||
          !["/opt/integrations/bin/gh", "/opt/integrations/bin/ntn"].includes(
            String(argv[0]),
          )
        )
          return exec(argv, options, ctx);
        const variables = Object.values(options?.env ?? {});
        const variable =
          argv[0] === "/opt/integrations/bin/gh"
            ? "GH_TOKEN"
            : "NOTION_API_TOKEN";
        isolated.push(
          markers.every(
            (marker) => !variables.some((value) => value.includes(marker)),
          ),
        );
        pending.push(
          (await substituted(
            cradle.runner,
            env.id,
            variable === "GH_TOKEN"
              ? "https://api.github.com/user"
              : "https://api.notion.com/v1/users/me",
            `Bearer ${options?.env?.[variable] ?? ""}`,
          )) === `Bearer ${expectedToken}`,
        );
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
          connection: notionId,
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
      expect(pending).toEqual([true, true, true]);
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

  it("refuses a command whose client is unavailable without running it or reading the credential", async () => {
    const unavailable =
      "The glab 1.140.0 client is not available: fixture reason.";
    const ready = vi.fn(() => Promise.resolve(err(unavailable)));
    const process = newAgentProcess(getContainer().cradle, {
      integrationClis: asValue({ start: () => Promise.resolve(), ready }),
    });
    processes.push(process);
    const cradle = process.cradle;
    const agent = await seededAgent(cradle);
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "Unavailable client fixture",
      kind: "gitlab",
      authMode: "token",
      credentialCiphertext: cradle.secretCipher.encrypt(
        token,
        integrationCredentialContext(connectionId),
      ),
    });
    await grantNative(cradle.database, connectionId, {
      scopeId: agent.scopeId,
    });
    await grantCommand(cradle.database, connectionId, agent.scopeId);
    const env = cradle.runner.env(agent.id, "/work");
    const launch = vi.spyOn(env, "exec");
    const credential = vi.spyOn(cradle.integrations, "credential");

    const result = await runIntegrationCommand(
      cradle,
      agent.id,
      "glab",
      { connection: connectionId, args: ["mr", "list"] },
      env,
      context,
    );

    expect(result._unsafeUnwrapErr()).toBe(unavailable);
    expect(ready).toHaveBeenCalledWith("glab");
    expect(launch).not.toHaveBeenCalled();
    expect(credential).not.toHaveBeenCalled();
    launch.mockResolvedValue(executed({ exitCode: 0 }));
    const git = await runIntegrationCommand(
      cradle,
      agent.id,
      "gitlab_git",
      { connection: connectionId, cwd: "/work/widgets", args: ["status"] },
      env,
      context,
    );
    expect(git.isOk()).toBe(true);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("sends Plane command requests from the server to the connection's instance only under a grant", async () => {
    const cradle = processCradle();
    const agent = await seededAgent(cradle);
    const connectionId = randomUUID();
    await cradle.database.insert(integrationTable).values({
      id: connectionId,
      name: "Plane fixture",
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
        { connection: connectionId, args },
        undefined,
        context,
      );
    expect((await run(["api", "v1/users/me/"])).isErr()).toBe(true);
    await grantCommand(cradle.database, connectionId, agent.scopeId);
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
