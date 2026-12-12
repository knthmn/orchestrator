import { isDeepStrictEqual } from "node:util";

import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  AgentDoc,
  AssistantEntry,
  configure,
  type ConversationId,
  type Cursor,
  type EntryId,
  type TaskRecord,
  type JsonObject,
  type Session,
} from "@earendil-works/pi-durable";

import { ModelPoolId } from "@/definitions/modelPool.defn";
import { poolModel } from "@/server/models/pools";

import { SubagentsDoc } from "./subagentExtension";

type Mapping = ReadonlyMap<string, string>;

type RegistryChange = {
  conversationId: ConversationId;
  name: string;
  previous: JsonObject;
  poolId: string | null;
};
type ModelChange = {
  conversationId: ConversationId;
  previous: { provider: string; modelId: string };
  poolId: string;
};
type Plan = { registries: RegistryChange[]; models: ModelChange[] };

export type ModelPoolTransitionSummary = {
  subagents: number;
  conversations: number;
};

function mappedPool(mapping: Mapping, selector: unknown): string {
  if (typeof selector !== "string") {
    throw new Error("The previous model selector is invalid");
  }
  const pool = mapping.get(selector);
  if (pool === undefined) {
    throw new Error("A previous model selector has no verified pool mapping");
  }
  return ModelPoolId.parse(pool).toLowerCase();
}

function hasPreviousSelection(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(hasPreviousSelection);
  if (
    (value as Record<string, unknown>)["provider"] === "tier" ||
    Object.hasOwn(value, "tier")
  ) {
    return true;
  }
  return Object.values(value).some(hasPreviousSelection);
}

async function referencedToolSelection(
  session: Session,
  task: TaskRecord<JsonValue, JsonValue, JsonValue>,
  context: Context,
): Promise<boolean> {
  if (task.kind !== "pi.tool") return false;
  const input = task.input;
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A live tool task has an unsupported input shape");
  }
  if (input["kind"] === "nested") return false;
  if (input["kind"] !== undefined && input["kind"] !== "model") {
    throw new Error("A live tool task has an unsupported input shape");
  }
  const assistant = input["assistant"];
  const callId = input["callId"];
  if (
    typeof assistant !== "number" ||
    !Number.isSafeInteger(assistant) ||
    assistant <= 0 ||
    typeof callId !== "string"
  ) {
    throw new Error("A live tool task has an invalid assistant call reference");
  }
  const entry = await session.commit(
    (tx) => tx.entry(AssistantEntry, assistant as EntryId),
    context,
  );
  const message = entry?.model?.[0];
  const call =
    message?.role === "assistant"
      ? message.content.find(
          (item) => item.type === "toolCall" && item.id === callId,
        )
      : undefined;
  if (call?.type !== "toolCall") {
    throw new Error("A live tool task has no resolvable assistant call");
  }
  return hasPreviousSelection(call.arguments);
}

async function planTransition(
  session: Session,
  mapping: Mapping,
  context: Context,
): Promise<Plan> {
  for (const pool of mapping.values()) ModelPoolId.parse(pool);
  let cursor: Cursor | undefined;
  do {
    const page = await session.commit(
      (tx) => tx.scanTasks({}, 100, cursor),
      context,
    );
    for (const task of page.items) {
      if (
        task.state.status !== "terminal" &&
        (hasPreviousSelection(task) ||
          (await referencedToolSelection(session, task, context)))
      ) {
        throw new Error(
          "A live task needs a separate model-selection transition",
        );
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);

  const plan: Plan = { registries: [], models: [] };
  do {
    const page = await session.commit(
      (tx) => tx.scanConversations({}, 100, cursor),
      context,
    );
    for (const conversation of page.items) {
      const registry = await session.snapshot(
        SubagentsDoc,
        conversation.id,
        context,
      );
      for (const [name, entry] of Object.entries(registry?.agents ?? {})) {
        const stored = entry as unknown as JsonObject;
        if (Object.hasOwn(stored, "poolId")) {
          if (stored["poolId"] !== null) ModelPoolId.parse(stored["poolId"]);
          continue;
        }
        const selector = stored["tier"];
        plan.registries.push({
          conversationId: conversation.id,
          name,
          previous: structuredClone(stored),
          poolId: selector === null ? null : mappedPool(mapping, selector),
        });
      }
      const agent = await session.snapshot(AgentDoc, conversation.id, context);
      if (agent?.model?.provider === "tier") {
        plan.models.push({
          conversationId: conversation.id,
          previous: { ...agent.model },
          poolId: mappedPool(mapping, agent.model.modelId),
        });
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return plan;
}

function summary(plan: Plan): ModelPoolTransitionSummary {
  return {
    subagents: plan.registries.length,
    conversations: plan.models.length,
  };
}

export async function inspectModelPoolTransition(
  session: Session,
  mapping: Mapping,
  context: Context,
): Promise<ModelPoolTransitionSummary> {
  return summary(await planTransition(session, mapping, context));
}

export async function applyModelPoolTransition(
  session: Session,
  mapping: Mapping,
  context: Context,
): Promise<ModelPoolTransitionSummary> {
  const plan = await planTransition(session, mapping, context);
  if (plan.registries.length === 0 && plan.models.length === 0) {
    return summary(plan);
  }
  await session.commit(async (tx) => {
    for (const change of plan.registries) {
      const registry = await tx.doc(SubagentsDoc, change.conversationId);
      const entry = registry.agents[change.name];
      if (!isDeepStrictEqual(entry, change.previous)) {
        throw new Error("Subagent state changed after transition preflight");
      }
      if (entry === undefined) throw new Error("The subagent no longer exists");
      entry.poolId = change.poolId;
      delete (entry as unknown as JsonObject)["tier"];
    }
    for (const change of plan.models) {
      const agent = await tx.doc(AgentDoc, change.conversationId);
      if (!isDeepStrictEqual(agent.model, change.previous)) {
        throw new Error("Agent model changed after transition preflight");
      }
      await configure(tx, change.conversationId, {
        model: poolModel(change.poolId),
      });
    }
  }, context);
  return summary(plan);
}
