import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  AssistantEntry,
  configure,
  type ConversationId,
  createSession,
  defineDoc,
  defineTask,
  type JsonObject,
  MemoryStorage,
  ProviderDoc,
  type ModelRef,
  type Session,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import { describe, expect, it, vi } from "vite-plus/test";

import { SubagentListDto } from "@/definitions/subagent.defn";
import {
  applyModelPoolTransition,
  inspectModelPoolTransition,
} from "@/server/agents/modelPoolTransition";
import { listSubagents, SubagentsDoc } from "@/server/agents/subagentExtension";

const context = BACKGROUND_CONTEXT;
const LARGE_POOL = "11111111-1111-4111-8111-111111111111";
const MEDIUM_POOL = "22222222-2222-4222-8222-222222222222";
const OTHER_POOL = "33333333-3333-4333-8333-333333333333";
const mapping = new Map([
  ["large", LARGE_POOL],
  ["medium", MEDIUM_POOL],
]);

const PreviousSubagentsDoc = defineDoc<JsonObject>({
  kind: "app.subagents",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ agents: {} }),
  checkpointWhen: () => false,
});

async function fixture() {
  const storage = new MemoryStorage();
  const writes: (readonly StorageWrite[])[] = [];
  const commit = storage.commit.bind(storage);
  const commits = vi
    .spyOn(storage, "commit")
    .mockImplementation((batches, receive, context) => {
      writes.push(...structuredClone(batches));
      return commit(batches, receive, context);
    });
  const session = createSession(storage);
  const { parent, child, direct, current, at } = await session.commit(
    async (tx) => {
      const parent = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const child = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const direct = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const current = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      await configure(tx, parent.id, {
        model: { provider: "tier", modelId: "medium" },
      });
      await configure(tx, child.id, {
        model: { provider: "tier", modelId: "large" },
        instructions: "Synthetic child instructions",
      });
      (await tx.doc(AgentDoc, child.id)).tools = ["read"];
      (await tx.doc(ProviderDoc, child.id)).sessionId =
        "synthetic-provider-session";
      await configure(tx, direct.id, {
        model: { provider: "synthetic-api", modelId: "test-model" },
      });
      await configure(tx, current.id, {
        model: { provider: "pool", modelId: OTHER_POOL },
      });
      const old = await tx.doc(PreviousSubagentsDoc, parent.id);
      old["agents"] = {
        worker: {
          conversationId: child.id,
          tier: "large",
          tools: ["read"],
          task: "Synthetic task",
          spawnedAt: 0,
          reported: [9],
        },
        direct: {
          conversationId: direct.id,
          tier: null,
          tools: [],
          task: "Direct model",
          spawnedAt: 0,
          reported: [],
        },
        current: {
          conversationId: current.id,
          poolId: OTHER_POOL,
          tools: [],
          task: "Current pool",
          spawnedAt: 0,
          reported: [],
        },
      };
      const at = await tx.appendEntry(child.id, {
        kind: "test.history",
        data: { text: "Synthetic history" },
      });
      return {
        parent: parent.id,
        child: child.id,
        direct: direct.id,
        current: current.id,
        at: at.id,
      };
    },
    context,
  );
  await session.commit(async (tx) => {
    const registry = await tx.doc(PreviousSubagentsDoc, parent);
    const agents = registry["agents"] as JsonObject;
    (agents["worker"] as JsonObject)["reported"] = [9, 10];
  }, context);
  commits.mockClear();
  return {
    storage,
    session,
    commits,
    writes,
    parent,
    child,
    direct,
    current,
    at,
  };
}

async function latestModel(session: Session, conversationId: ConversationId) {
  return (await session.snapshot(AgentDoc, conversationId, context))?.model;
}

describe("model pool durable transition", () => {
  it("repairs delta-backed registry entries and model refs without changing other state", async () => {
    const f = await fixture();
    expect(
      SubagentListDto.safeParse({
        subagents: await listSubagents(f.session, f.parent, context),
      }).success,
    ).toBe(false);
    await expect(
      inspectModelPoolTransition(f.session, mapping, context),
    ).resolves.toEqual({ subagents: 2, conversations: 2 });
    expect(f.commits).not.toHaveBeenCalled();
    await expect(
      applyModelPoolTransition(f.session, mapping, context),
    ).resolves.toEqual({ subagents: 2, conversations: 2 });
    expect(f.commits).toHaveBeenCalledOnce();
    const registry = await f.session.snapshot(SubagentsDoc, f.parent, context);
    expect(registry?.agents["worker"]).toMatchObject({
      poolId: LARGE_POOL,
      reported: [9, 10],
      task: "Synthetic task",
    });
    expect(registry?.agents["worker"]).not.toHaveProperty("tier");
    expect(registry?.agents["direct"]?.poolId).toBeNull();
    expect(registry?.agents["current"]?.poolId).toBe(OTHER_POOL);
    expect(
      SubagentListDto.safeParse({
        subagents: await listSubagents(f.session, f.parent, context),
      }).success,
    ).toBe(true);
    expect(await f.session.snapshot(AgentDoc, f.child, context)).toMatchObject({
      model: { provider: "pool", modelId: LARGE_POOL },
      instructions: "Synthetic child instructions",
      tools: ["read"],
    });
    expect(
      (await f.session.snapshot(ProviderDoc, f.child, context))?.sessionId,
    ).toBe("synthetic-provider-session");
    expect(await latestModel(f.session, f.parent)).toEqual({
      provider: "pool",
      modelId: MEDIUM_POOL,
    });
    expect(await latestModel(f.session, f.direct)).toEqual({
      provider: "synthetic-api",
      modelId: "test-model",
    });
    expect(await latestModel(f.session, f.current)).toEqual({
      provider: "pool",
      modelId: OTHER_POOL,
    });
    await expect(
      applyModelPoolTransition(f.session, mapping, context),
    ).resolves.toEqual({ subagents: 0, conversations: 0 });
    expect(f.commits).toHaveBeenCalledOnce();
    await f.session.close(context);
  });

  it("canonicalizes alphabetic UUID mappings before storing pool references", async () => {
    const f = await fixture();
    const upper = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    const mixed = new Map([
      ["large", upper],
      ["medium", MEDIUM_POOL],
    ]);
    await applyModelPoolTransition(f.session, mixed, context);
    expect(await latestModel(f.session, f.child)).toEqual({
      provider: "pool",
      modelId: upper.toLowerCase(),
    });
    expect(
      (await f.session.snapshot(SubagentsDoc, f.parent, context))?.agents[
        "worker"
      ]?.poolId,
    ).toBe(upper.toLowerCase());
    await f.session.close(context);
  });

  it("stops on unmapped selectors before committing any changes", async () => {
    const f = await fixture();
    await expect(
      applyModelPoolTransition(
        f.session,
        new Map([["medium", MEDIUM_POOL]]),
        context,
      ),
    ).rejects.toThrow("no verified pool mapping");
    expect(f.commits).not.toHaveBeenCalled();
    expect(await latestModel(f.session, f.parent)).toEqual({
      provider: "tier",
      modelId: "medium",
    });
    expect(
      (await f.session.snapshot(SubagentsDoc, f.parent, context))?.agents[
        "worker"
      ],
    ).not.toHaveProperty("poolId");
    await f.session.close(context);
  });

  it("persists repaired state across reopening storage", async () => {
    const f = await fixture();
    await applyModelPoolTransition(f.session, mapping, context);
    const copy = new MemoryStorage();
    await copy.commit(f.writes, () => undefined, context);
    await f.session.close(context);
    const reopened = createSession(copy);
    expect(
      SubagentListDto.safeParse({
        subagents: await listSubagents(reopened, f.parent, context),
      }).success,
    ).toBe(true);
    expect(await latestModel(reopened, f.child)).toEqual({
      provider: "pool",
      modelId: LARGE_POOL,
    });
    await expect(
      applyModelPoolTransition(reopened, mapping, context),
    ).resolves.toEqual({ subagents: 0, conversations: 0 });
    await reopened.close(context);
  });

  it("preserves historical agent state and can repair an explicitly created historical fork", async () => {
    const f = await fixture();
    await applyModelPoolTransition(f.session, mapping, context);
    expect(
      (await f.session.snapshotAsOf(AgentDoc, f.child, f.at, context))?.model,
    ).toEqual({ provider: "tier", modelId: "large" });
    const fork = await f.session.commit(
      (tx) =>
        tx.forkConversation(f.child, f.at, {
          ownership: { kind: "ownerless" },
        }),
      context,
    );
    expect(await latestModel(f.session, fork.id)).toEqual({
      provider: "tier",
      modelId: "large",
    });
    await expect(
      applyModelPoolTransition(f.session, mapping, context),
    ).resolves.toEqual({ subagents: 0, conversations: 1 });
    expect(await latestModel(f.session, fork.id)).toEqual({
      provider: "pool",
      modelId: LARGE_POOL,
    });
    expect(
      (await f.session.snapshotAsOf(AgentDoc, f.child, f.at, context))?.model,
    ).toEqual({ provider: "tier", modelId: "large" });
    await f.session.close(context);
  });

  it("rolls back the entire session when state changes after preflight", async () => {
    const f = await fixture();
    const read = f.session.snapshot.bind(f.session);
    const snapshot = vi
      .spyOn(f.session, "snapshot")
      .mockImplementation(async (...args: Parameters<typeof read>) => {
        const value = await read(...args);
        if (Object.is(args[0], AgentDoc) && Object.is(args[1], f.current)) {
          await f.session.commit(
            (tx) =>
              configure(tx, f.child, {
                model: { provider: "pool", modelId: OTHER_POOL },
              }),
            context,
          );
        }
        return value;
      });
    await expect(
      applyModelPoolTransition(f.session, mapping, context),
    ).rejects.toThrow("model changed after transition preflight");
    snapshot.mockRestore();
    expect(
      (await f.session.snapshot(SubagentsDoc, f.parent, context))?.agents[
        "worker"
      ],
    ).not.toHaveProperty("poolId");
    expect(await latestModel(f.session, f.parent)).toEqual({
      provider: "tier",
      modelId: "medium",
    });
    expect(await latestModel(f.session, f.child)).toEqual({
      provider: "pool",
      modelId: OTHER_POOL,
    });
    await f.session.close(context);
  });

  it("scans more than one page without creating absent registry documents", async () => {
    const storage = new MemoryStorage();
    const session = createSession(storage);
    await session.commit(async (tx) => {
      for (let index = 0; index < 101; index++) {
        const conversation = await tx.createConversation({
          ownership: { kind: "ownerless" },
        });
        await configure(tx, conversation.id, {
          model: { provider: "tier", modelId: "large" },
        });
      }
    }, context);
    await expect(
      applyModelPoolTransition(session, mapping, context),
    ).resolves.toEqual({ subagents: 0, conversations: 101 });
    await expect(
      inspectModelPoolTransition(session, mapping, context),
    ).resolves.toEqual({ subagents: 0, conversations: 0 });
    await session.close(context);
  });

  it.each([
    "subagent",
    "create_agent",
    "update_agent",
    "legacy-model",
    "current-call",
  ] as const)(
    "inspects referenced model tool arguments for %s",
    async (kind) => {
      const f = await fixture();
      const work = defineTask<JsonObject, { phase: "call" }, null>({
        name: "pi.tool",
        version: kind === "legacy-model" ? 1 : 4,
        initial: () => ({ phase: "call" }),
        phases: {
          call: (_task, runtime, taskContext) =>
            runtime.commit(
              () => ({
                status: "terminal",
                outcome: { status: "completed", result: null },
              }),
              taskContext,
            ),
        },
        abort: (_task, runtime, taskContext) =>
          runtime.commit(
            () => ({ status: "terminal", outcome: { status: "aborted" } }),
            taskContext,
          ),
      });
      await f.session.commit(async (tx) => {
        const message: AssistantMessage = {
          role: "assistant",
          provider: "synthetic-provider",
          model: "synthetic-model",
          api: "openai-completions",
          stopReason: "toolUse",
          timestamp: 0,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          content: [
            {
              type: "toolCall",
              id: "previous-call",
              name: kind === "legacy-model" ? "subagent" : kind,
              arguments: {
                action: "spawn",
                name: "Synthetic worker",
                task: "Synthetic task",
                tier: "large",
              },
            },
            {
              type: "toolCall",
              id: "current-call",
              name: "create_agent",
              arguments: {
                name: "Synthetic current worker",
                role: "",
                instructions: "",
                pool: "Renamed pool",
              },
            },
          ],
        };
        const entry = await tx.appendEntry(AssistantEntry, f.parent, {
          model: [message],
        });
        await tx.createTask(
          work,
          {
            ...(kind === "legacy-model" ? {} : { kind: "model" }),
            assistant: entry.id,
            callId: kind === "current-call" ? "current-call" : "previous-call",
          },
          { ownership: { kind: "conversation" }, conversationId: f.parent },
        );
      }, context);
      f.commits.mockClear();
      if (kind === "current-call") {
        await expect(
          applyModelPoolTransition(f.session, mapping, context),
        ).resolves.toEqual({ subagents: 2, conversations: 2 });
      } else {
        await expect(
          applyModelPoolTransition(f.session, mapping, context),
        ).rejects.toThrow("live task");
        expect(f.commits).not.toHaveBeenCalled();
        expect(
          (await f.session.snapshot(SubagentsDoc, f.parent, context))?.agents[
            "worker"
          ],
        ).not.toHaveProperty("poolId");
      }
      await f.session.close(context);
    },
  );

  it.each(["input", "checkpoint"] as const)(
    "rejects previous selections in live task %s before any writes",
    async (location) => {
      const f = await fixture();
      const work = defineTask<
        { model?: ModelRef },
        { phase: "done"; model?: ModelRef },
        null
      >({
        name: "test.previous-model",
        version: 1,
        initial: () => ({
          phase: "done",
          ...(location === "checkpoint"
            ? { model: { provider: "tier", modelId: "large" } }
            : {}),
        }),
        phases: {
          done: (_task, runtime, taskContext) =>
            runtime.commit(
              () => ({
                status: "terminal",
                outcome: { status: "completed", result: null },
              }),
              taskContext,
            ),
        },
        abort: (_task, runtime, taskContext) =>
          runtime.commit(
            () => ({ status: "terminal", outcome: { status: "aborted" } }),
            taskContext,
          ),
      });
      await f.session.commit(
        (tx) =>
          tx.createTask(
            work,
            location === "input"
              ? { model: { provider: "tier", modelId: "large" } }
              : {},
            { ownership: { kind: "conversation" }, conversationId: f.child },
          ),
        context,
      );
      f.commits.mockClear();
      await expect(
        applyModelPoolTransition(f.session, mapping, context),
      ).rejects.toThrow("live task");
      expect(f.commits).not.toHaveBeenCalled();
      await f.session.close(context);
    },
  );
});
