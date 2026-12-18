import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { describe, expect, it, vi } from "vite-plus/test";

import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  systemText,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

describe("GitHub command tools on the agent desk", () => {
  const { getContainer } = useTestDependencies();
  it("discovers both clients, runs them in the chosen checkout, and withholds them from helpers", async () => {
    const app = newAgentProcess(getContainer().cradle);
    const { cradle } = app;
    const script = new Map<string, FakeToolCall>();
    const endpoint = await startFakeEndpoint({
      answer: (body) => {
        if (chatMessages(body).at(-1)?.role === "tool") return "Done";
        const call = script.get(lastUserText(body));
        return call ? { toolCalls: [call] } : "Done";
      },
    });
    try {
      await useEndpointAsPool(cradle, endpoint);
      const agent = await seededAgent(cradle);
      const token = `synthetic-${randomUUID()}`;
      const connection = (
        await cradle.integrations.create({
          kind: "github",
          name: "Local client fixture",
          credentialValue: token,
        })
      )._unsafeUnwrap();
      (
        await cradle.integrations.grant(
          connection.id,
          [{ kind: "scope", id: agent.scopeId }],
          "command",
          { kind: "person", id: "user-1", name: "Kent" },
        )
      )._unsafeUnwrap();
      const provider = vi.fn(() =>
        Promise.reject(new Error("Unexpected provider request")),
      );
      cradle.integrations.fetch = provider;
      const env = cradle.runner.env(agent.id, "/work");
      vi.spyOn(cradle.runner, "env").mockReturnValue(env);
      const cwd = join(env.cwd, "checkout with spaces");
      await mkdir(cwd);
      const init = await env.exec(
        ["/usr/bin/git", "init", "--quiet"],
        {
          cwd,
          inheritEnv: false,
          env: {
            HOME: cwd,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
          },
        },
        BACKGROUND_CONTEXT,
      );
      expect(init.ok && init.value.exitCode).toBe(0);
      const config = join(cwd, ".git/config");
      const originalConfig = await readFile(config, "utf8");
      const filename = "two words.txt";
      await writeFile(join(cwd, filename), "fixture");
      await writeFile(join(cwd, "another.txt"), "not selected");
      const homes: string[] = [];
      const exec = env.exec.bind(env);
      vi.spyOn(env, "exec").mockImplementation((argv, options, ctx) => {
        if (
          typeof argv !== "string" &&
          ["/usr/bin/git", "/opt/integrations/bin/gh"].includes(String(argv[0]))
        ) {
          if (options?.env?.["HOME"]) homes.push(options.env["HOME"]);
          if (argv[0] === "/opt/integrations/bin/gh")
            return exec(
              [
                process.execPath,
                "-e",
                `process.stdout.write(JSON.stringify([process.cwd(), process.env.GH_REPO, ...process.argv.slice(1)]));process.stderr.write("offline fixture");process.exitCode=7`,
                "--",
                ...argv.slice(1),
              ],
              options,
              ctx,
            );
        }
        return exec(argv, options, ctx);
      });
      const ask = async (name: string, args: object) => {
        const content = `Request ${randomUUID()}`;
        script.set(content, { name, arguments: args });
        const sent = (
          await cradle.desks.send(agent.id, {
            content,
            requestId: randomUUID(),
            from: { type: "user", userId: "tester", name: "Tester" },
          })
        )._unsafeUnwrap();
        (
          await cradle.desks.settled(agent.id, sent.submissionId)
        )._unsafeUnwrap();
        const result = lastToolResult(endpoint.bodies.at(-1)) ?? "";
        expect(result.includes(token)).toBe(false);
        return result;
      };
      for (const client of ["github_git", "github_gh"]) {
        expect(
          JSON.parse((await ask(client, {})).split("\n")[0] ?? ""),
        ).toMatchObject([{ id: connection.id, commandAccess: true }]);
      }
      const inputs = {
        connection: connection.id,
        repository: "example/offline",
        cwd,
      };
      expect(
        JSON.parse(
          await ask("github_git", {
            ...inputs,
            args: ["status", "--porcelain=v1", "-z", "--", filename],
          }),
        ),
      ).toEqual({ exitCode: 0, stdout: `?? ${filename}\0`, stderr: "" });
      expect(
        JSON.parse(
          await ask("github_gh", { ...inputs, args: ["help", "two words"] }),
        ),
      ).toEqual({
        exitCode: 7,
        stdout: JSON.stringify([cwd, inputs.repository, "help", "two words"]),
        stderr: "offline fixture",
      });
      expect(homes).toHaveLength(2);
      expect(homes.some((home) => existsSync(home))).toBe(false);
      expect((await readFile(config, "utf8")) === originalConfig).toBe(true);
      expect(existsSync(join(cwd, ".git-credentials"))).toBe(false);
      await ask("subagent", {
        action: "spawn",
        name: "helper",
        task: "List available tools",
      });
      const helperBody = () =>
        endpoint.bodies.find((body) =>
          systemText(body).includes('You are the subagent "helper"'),
        ) as { tools?: { function: { name: string } }[] } | undefined;
      await vi.waitFor(
        () => {
          expect(helperBody()).toBeDefined();
        },
        { timeout: 5000 },
      );
      const names =
        helperBody()?.tools?.map((tool) => tool.function.name) ?? [];
      expect(names).toContain("bash");
      expect(names).not.toContain("github_git");
      expect(names).not.toContain("github_gh");
      expect(JSON.stringify(endpoint.bodies).includes(token)).toBe(false);
      expect(provider).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await app.close();
      await endpoint.close();
    }
  }, 60_000);
});
