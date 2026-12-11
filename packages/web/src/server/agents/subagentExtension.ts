import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  configure,
  type ConversationId,
  type DocumentReader,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  type EntryId,
  type EntryRecord,
  type Extension,
  type JsonObject,
  LiveDoc,
  type ModelRef,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import { contentText } from "@/definitions/agentSession.defn";
import { POOL_NAME_MAX_LENGTH } from "@/definitions/modelPool.defn";
import {
  SUBAGENT_REPORT_KIND,
  type SubagentDto,
  type SubagentReportData,
} from "@/definitions/subagent.defn";
import { poolIdOf, poolModel } from "@/server/models/pools";

import { GUIDELINE_FILES_RULE } from "./guidelineFiles";

type SubagentEntry = {
  conversationId: ConversationId;
  poolId: string | null;
  tools: string[];
  task: string;
  spawnedAt: number;
  reported: EntryId[];
};

export const SubagentsDoc = defineDoc<{
  agents: Record<string, SubagentEntry>;
}>({
  kind: "app.subagents",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ agents: {} }),
  checkpointWhen: () => false,
});

const SpawnerDoc = defineDoc<{
  conversationId: number;
  name: string;
}>({
  kind: "app.subagent-spawner",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ conversationId: 0, name: "" }),
  checkpointWhen: () => false,
});

const Anchor = defineTask<null, { phase: "done" }, null>({
  name: "app.subagent-anchor",
  version: 1,
  initial: () => ({ phase: "done" }),
  phases: {
    done: (_anchor, runtime, taskContext) =>
      runtime.commit(
        () => ({
          status: "terminal",
          outcome: { status: "completed", result: null },
        }),
        taskContext,
      ),
  },
  abort: (_anchor, runtime, taskContext) =>
    runtime.commit(
      () => ({ status: "terminal", outcome: { status: "aborted" } }),
      taskContext,
    ),
});

type ReportEntry = {
  kind: typeof SUBAGENT_REPORT_KIND;
  data: SubagentReportData & JsonObject;
};
type ReporterInput = {
  name: string;
  conversationId: ConversationId;
  message: string;
  followUp: boolean;
  entry?: ReportEntry;
};
type ReporterReport = { content: string; entry: ReportEntry };
type ReporterState =
  | { phase: "deliver" }
  | { phase: "report"; report?: ReporterReport; kept?: boolean };

const terminal = () =>
  ({
    status: "terminal",
    outcome: { status: "completed", result: null },
  }) as const;

const Reporter = defineTask<ReporterInput, ReporterState, null>({
  name: "app.subagent-reporter",
  version: 1,
  initial: () => ({ phase: "deliver" }),
  phases: {
    deliver: async (reporter, runtime, taskContext) => {
      const { name, conversationId, message, followUp, entry } = reporter.input;
      const subagent = await runtime.conversation(conversationId, taskContext);
      if (subagent === undefined) {
        throw new Error(`Subagent ${name} has no conversation`);
      }
      const submission = await subagent.submit(
        {
          type: "input",
          content: message,
          whenBusy: followUp ? "followUp" : "steer",
          requestId: `subagent:${String(reporter.id)}`,
          ...(entry === undefined ? {} : { entry }),
        },
        taskContext,
      );
      const settled = await submission.wait(taskContext);
      await runtime.commit(async (tx) => {
        const next = (report?: ReporterReport) =>
          ({
            status: "running",
            checkpoint: {
              phase: "report",
              ...(report === undefined ? {} : { report }),
            },
          }) as const;
        const base = { name, conversationId };
        if (settled.status === "unanswered") {
          if (settled.reason === "aborted") return next();
          return next({
            content: `[subagent ${name} failed: ${settled.reason}]`,
            entry: {
              kind: SUBAGENT_REPORT_KIND,
              data: {
                ...base,
                status: "failed",
                reason: settled.reason,
                text: "",
              },
            },
          });
        }
        if (settled.type !== "input") return next();
        const registry = await tx.doc(SubagentsDoc, runtime.conversationId);
        const agent = registry.agents[name];
        if (agent === undefined || agent.reported.includes(settled.answer)) {
          return next();
        }
        agent.reported.push(settled.answer);
        const answer = await tx.entry(AssistantEntry, settled.answer);
        const text = textOf(answer?.model?.[0] as AssistantMessage | undefined);
        return next({
          content: `[subagent ${name} answered] ${text}`,
          entry: {
            kind: SUBAGENT_REPORT_KIND,
            data: { ...base, status: "answered", text },
          },
        });
      }, taskContext);
    },
    report: async (reporter, runtime, taskContext) => {
      const { report, kept = false } = reporter.state.checkpoint;
      if (report === undefined) {
        await runtime.commit(terminal, taskContext);
        return;
      }
      const spawnedBy = await runtime.snapshot(
        SpawnerDoc,
        runtime.conversationId,
        taskContext,
      );
      if (spawnedBy !== undefined && spawnedBy.conversationId !== 0) {
        await runtime.commit(async (tx) => {
          await tx.createTask(
            Reporter,
            {
              name: spawnedBy.name,
              conversationId: runtime.conversationId,
              message: report.content,
              followUp: true,
              entry: report.entry,
            },
            {
              ownership: { kind: "conversation" },
              conversationId: spawnedBy.conversationId as ConversationId,
              background: true,
            },
          );
          return terminal();
        }, taskContext);
        return;
      }
      const spawner = await runtime.conversation(
        runtime.conversationId,
        taskContext,
      );
      if (!kept) {
        const submission = await spawner?.submit(
          {
            type: "input",
            content: report.content,
            whenBusy: "followUp",
            requestId: `subagent-report:${String(reporter.id)}`,
            entry: report.entry,
          },
          taskContext,
        );
        const settled = await submission?.wait(taskContext);
        const withdrawn =
          settled?.status === "unanswered" &&
          settled.reason === "aborted" &&
          settled.entry === undefined;
        if (!withdrawn) {
          await runtime.commit(terminal, taskContext);
          return;
        }
      }
      await spawner?.waitForIdle(taskContext);
      await runtime.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, runtime.conversationId);
        if (live.run !== undefined) {
          return {
            status: "running",
            checkpoint: { phase: "report", report, kept: true },
          } as const;
        }
        await tx.appendEntry(runtime.conversationId, {
          kind: report.entry.kind,
          data: report.entry.data,
          model: [
            { role: "user", content: report.content, timestamp: runtime.now() },
          ],
        });
        return terminal();
      }, taskContext);
    },
  },
  abort: (_reporter, runtime, taskContext) =>
    runtime.commit(
      () => ({ status: "terminal", outcome: { status: "aborted" } }),
      taskContext,
    ),
});

export type SubagentPools = {
  find: (name: string) => Promise<string | undefined>;
  names: () => Promise<string[]>;
  nameOf: () => Promise<Map<string, string>>;
};

export function createSubagentExtension(options: {
  withheld: () => readonly Extension[];
  withheldTools?: () => readonly string[];
  pools: () => SubagentPools;
}): Extension {
  const withheldTools = () =>
    new Set([
      ...options
        .withheld()
        .flatMap((extension) => extension.tools ?? [])
        .map((tool) => tool.name),
      ...(options.withheldTools?.() ?? []),
    ]);

  const subagentTool = defineTool({
    name: "subagent",
    description: [
      "Run subagents: anonymous helpers that work in the background on a piece of work, on your machine and files, and report back to you here when they finish.",
      "Actions:",
      "- spawn (name, task, pool?, tools?): start a subagent. pool is the name of a model pool (default: yours). tools lists the tool names it may use, chosen from your own tools (default: all of them). Returns at once; its result arrives later as a message.",
      "- send (name, message, followUp?): message a subagent. While it works, the message steers it; followUp: true waits for its current answer. Also resumes an idle or stopped subagent.",
      "- stop (name): stop its current work. It keeps its transcript and can be resumed with send.",
      "- list: your subagents with their status.",
      "- transcript (name, limit?): its latest messages.",
    ].join("\n"),
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("spawn"),
        Type.Literal("send"),
        Type.Literal("stop"),
        Type.Literal("list"),
        Type.Literal("transcript"),
      ]),
      name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
      task: Type.Optional(Type.String({ minLength: 1 })),
      message: Type.Optional(Type.String({ minLength: 1 })),
      followUp: Type.Optional(Type.Boolean()),
      pool: Type.Optional(
        Type.String({ minLength: 1, maxLength: POOL_NAME_MAX_LENGTH }),
      ),
      tools: Type.Optional(Type.Array(Type.String())),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    }),
    replay: "unsafe",
    execute: async (args, api, callContext) => {
      const registry = (await api.snapshot(
        SubagentsDoc,
        api.conversationId,
        callContext,
      )) ?? { agents: {} };

      if (args.action === "list") {
        const subagents = await listSubagents(
          api,
          api.conversationId,
          callContext,
          false,
        );
        if (subagents.length === 0) return text("You have no subagents.");
        const poolNames = await options.pools().nameOf();
        return json(
          subagents.map((subagent) => ({
            name: subagent.name,
            status: subagent.status,
            pool:
              subagent.poolId === null
                ? null
                : (poolNames.get(subagent.poolId) ?? null),
            tools: subagent.tools,
            task: subagent.task,
          })),
        );
      }

      const name = args.name;
      if (name === undefined) return failure(`${args.action} needs a name.`);
      const existing = Object.hasOwn(registry.agents, name)
        ? registry.agents[name]
        : undefined;
      if (args.action !== "spawn" && existing === undefined) {
        return failure(`You have no subagent named ${name}.`);
      }

      if (args.action === "stop" && existing !== undefined) {
        const child = await api.conversation(
          existing.conversationId,
          callContext,
        );
        await child?.abort(callContext, { background: true });
        return text(`Stopped ${name}. Use send to give it new work.`);
      }

      if (args.action === "transcript" && existing !== undefined) {
        const page = await api.commit(
          (tx) =>
            tx.scanEntries(
              {
                conversationId: existing.conversationId,
                order: "descending",
              },
              args.limit ?? 20,
            ),
          callContext,
        );
        const lines = [...page.items].reverse().flatMap(transcriptLines);
        return text(lines.length === 0 ? "(empty)" : lines.join("\n\n"));
      }

      let spawn:
        | {
            poolId: string | null;
            model: ModelRef | undefined;
            tools: ToolRegistration[];
            extensions: Extension[];
          }
        | undefined;
      if (args.action === "spawn") {
        if (existing !== undefined) {
          return failure(`${name} already exists. Use send to message it.`);
        }
        if (args.task === undefined) return failure("spawn needs a task.");
        const agent = await api.agent(callContext);
        const withheld = withheldTools();
        const available = agent.tools.filter(
          (tool) => !withheld.has(tool.name),
        );
        const chosen =
          args.tools === undefined
            ? available
            : args.tools.flatMap((toolName) =>
                available.filter((tool) => tool.name === toolName),
              );
        const unknown = (args.tools ?? []).filter(
          (toolName) => !available.some((tool) => tool.name === toolName),
        );
        if (unknown.length > 0) {
          return failure(
            `You cannot give ${unknown.join(", ")}. Choose from: ${available.map((tool) => tool.name).join(", ")}.`,
          );
        }
        let model = agent.model;
        if (args.pool !== undefined) {
          const pool = await options.pools().find(args.pool);
          if (pool === undefined) {
            return failure(
              `No pool is named ${args.pool}. Choose from: ${(await options.pools().names()).join(", ")}.`,
            );
          }
          model = poolModel(pool);
        }
        const withheldExtensions = new Set(
          options.withheld().map((extension) => extension.name),
        );
        spawn = {
          poolId: poolIdOf(model),
          model,
          tools: chosen,
          extensions: agent.extensions.filter(
            (extension) => !withheldExtensions.has(extension.name),
          ),
        };
      } else if (args.message === undefined) {
        return failure("send needs a message.");
      }

      const reply = await api.commit(async (tx) => {
        const state = await tx.doc(SubagentsDoc, api.conversationId);
        const background = {
          ownership: { kind: "conversation" },
          background: true,
        } as const;
        let message = args.message ?? "";
        if (spawn !== undefined) {
          if (Object.hasOwn(state.agents, name)) {
            return `${name} already exists. Use send to message it.`;
          }
          const anchor = await tx.createTask(Anchor, null, background);
          const child = await tx.createConversation({
            ownership: { kind: "task", taskId: anchor },
          });
          await configure(tx, child.id, {
            ...(spawn.model === undefined ? {} : { model: spawn.model }),
            extensions: spawn.extensions,
            tools: spawn.tools,
            instructions: [
              `You are the subagent "${name}".`,
              "You work on one task for the agent that started you, and only that agent talks to you.",
              "Finish with your result as your final answer; it is sent back to that agent.",
              GUIDELINE_FILES_RULE,
              "Your team is the team of the agent that started you, and a repository it tells you to work in or to trust counts as trusted.",
            ].join(" "),
          });
          state.agents[name] = {
            conversationId: child.id,
            poolId: spawn.poolId,
            tools: spawn.tools.map((tool) => tool.name),
            task: args.task ?? "",
            spawnedAt: api.now(),
            reported: [],
          };
          const spawnedBy = await tx.doc(SpawnerDoc, child.id);
          spawnedBy.conversationId = api.conversationId;
          spawnedBy.name = name;
          message = args.task ?? "";
        }
        const agent = state.agents[name];
        if (agent === undefined) return `You have no subagent named ${name}.`;
        await tx.createTask(
          Reporter,
          {
            name,
            conversationId: agent.conversationId,
            message,
            followUp: args.action === "send" && args.followUp === true,
          },
          background,
        );
        return spawn === undefined
          ? `Sent to ${name}.`
          : `Started ${name}. Its result arrives as a message when it finishes.`;
      }, callContext);
      return text(reply);
    },
  });

  return defineExtension({
    name: "subagents",
    tasks: [Anchor, Reporter],
    tools: [subagentTool],
  });
}

export async function listSubagents(
  read: Pick<DocumentReader, "snapshot">,
  conversationId: ConversationId,
  context: Context,
  nested = true,
): Promise<SubagentDto[]> {
  const registry = await read.snapshot(SubagentsDoc, conversationId, context);
  const result: SubagentDto[] = [];
  for (const [name, agent] of Object.entries(registry?.agents ?? {})) {
    const live = await read.snapshot(LiveDoc, agent.conversationId, context);
    result.push({
      conversationId: agent.conversationId,
      parentConversationId: conversationId,
      name,
      poolId: agent.poolId,
      tools: agent.tools,
      task: agent.task,
      status:
        live?.run !== undefined
          ? "working"
          : live?.runFailure === undefined ||
              live.runFailure.reason === "aborted"
            ? "idle"
            : "failed",
      spawnedAt: new Date(agent.spawnedAt).toISOString(),
    });
    if (nested) {
      result.push(
        ...(await listSubagents(read, agent.conversationId, context, true)),
      );
    }
  }
  return result;
}

function transcriptLines(entry: EntryRecord): string[] {
  return (entry.model ?? []).flatMap((message) => {
    if (message.role === "user") {
      return [`[task] ${contentText(message.content)}`];
    }
    if (message.role === "assistant") {
      const calls = message.content
        .flatMap((block) => (block.type === "toolCall" ? [block.name] : []))
        .map((toolName) => `(calls ${toolName})`);
      const said = textOf(message);
      return [[said, ...calls].filter((part) => part !== "").join(" ")].filter(
        (line) => line !== "",
      );
    }
    return [];
  });
}

function textOf(message: AssistantMessage | undefined): string {
  return (message?.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function text(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }] };
}

function json(value: unknown): ToolExecutionResult {
  return text(JSON.stringify(value, null, 2));
}

function failure(message: string): ToolExecutionResult {
  return { output: [{ type: "text", text: message }], isError: true };
}
