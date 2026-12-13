import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type DocumentId,
  ROOT_CONVERSATION_ID,
  UsageDoc,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import {
  createDurableSession,
  claimDurableSession,
  PostgresDurableStorage,
} from "@/server/services/PostgresDurableStorage";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

async function ledger(
  storage: PostgresDurableStorage,
  conversationId: ConversationId,
  models: Record<string, { input: number; output: number; cacheRead?: number }>,
) {
  const definition = UsageDoc.definition;
  await commitWrites(
    storage,
    [
      {
        type: "document.create",
        record: {
          id: await storage.mintId<DocumentId>(),
          kind: definition.kind,
          scope: { kind: "conversation", conversationId },
          history: "latest",
          fork: "initial",
        },
        content: {
          kind: "base",
          version: definition.version,
          value: { models, tools: { example: { input: 999, output: 999 } } },
        },
      },
    ],
    BACKGROUND_CONTEXT,
  );
}

describe("SubagentUsageService", () => {
  const { getContainer } = useTestDependencies();
  async function open(sessionId: string) {
    const { cradle } = getContainer();
    const key = await createDurableSession(cradle.database, sessionId);
    const session = await claimDurableSession(cradle.database, {
      id: sessionId,
      key,
    });
    return PostgresDurableStorage.open(cradle, session, {
      retryPolicy: { attempts: 1, initialDelayMs: 0, maxDelayMs: 0 },
    });
  }

  it("keeps reused conversation IDs in different desks separate and includes root and child calls once", async () => {
    const { cradle } = getContainer();
    const first = await rootDefaultAgent(cradle);
    const second = {
      ...first,
      id: randomUUID(),
      deskSessionId: randomUUID(),
      address: "123abc",
      name: "Second desk",
    };
    await cradle.database.insert(agentTable).values(second);
    const a = await open(first.deskSessionId);
    const b = await open(second.deskSessionId);
    const child = await a.mintId<ConversationId>();
    expect(await b.mintId<ConversationId>()).toBe(child);
    const nested = await a.mintId<ConversationId>();
    await ledger(a, ROOT_CONVERSATION_ID, { one: { input: 10, output: 5 } });
    await ledger(a, child, {
      one: { input: 8, output: 2, cacheRead: 80 },
      two: { input: 1, output: 4 },
    });
    await ledger(a, nested, { two: { input: 4, output: 6 } });
    await ledger(b, child, {});
    expect((await cradle.subagentUsage.read(first.id))._unsafeUnwrap()).toEqual(
      {
        parentTotalTokens: 40,
        subagents: [
          {
            conversationId: child,
            inputTokens: 9,
            outputTokens: 6,
            share: 15 / 40,
          },
          {
            conversationId: nested,
            inputTokens: 4,
            outputTokens: 6,
            share: 10 / 40,
          },
        ],
      },
    );
    expect(
      (await cradle.subagentUsage.read(second.id))._unsafeUnwrap(),
    ).toEqual({
      parentTotalTokens: 0,
      subagents: [
        { conversationId: child, inputTokens: 0, outputTokens: 0, share: null },
      ],
    });
    await a.close(BACKGROUND_CONTEXT);
    await b.close(BACKGROUND_CONTEXT);
  });

  it("distinguishes an unused desk from an unknown agent", async () => {
    const { cradle } = getContainer();
    const first = await rootDefaultAgent(cradle);
    const agent = {
      ...first,
      id: randomUUID(),
      deskSessionId: randomUUID(),
      address: "def123",
      name: "Unused desk",
    };
    await cradle.database.insert(agentTable).values(agent);
    expect((await cradle.subagentUsage.read(agent.id))._unsafeUnwrap()).toEqual(
      { parentTotalTokens: 0, subagents: [] },
    );
    expect(
      (await cradle.subagentUsage.read(randomUUID()))._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_NOT_FOUND" });
  });
});
