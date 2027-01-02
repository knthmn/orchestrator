import type {
  ConversationId,
  EntryId,
  SettledSubmissionRecord,
  SubmissionId,
} from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { and, eq, inArray, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  AgentSessionUpdate,
  ConversationHistory,
  QueuedInput,
} from "@/definitions/agentSession.defn";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import {
  DESK_MESSAGE_KIND,
  DeskMessageData,
  type DeskMessageSender,
  type DeskDelivery,
  type DeskQueuedMessage,
  type DeskUpdate,
  HISTORY_PAGE_SIZE,
  formatMessageId,
  type MessageId,
  messageBody,
  type QuotedMessage,
} from "@/definitions/desk.defn";
import {
  SUBAGENT_REPORT_KIND,
  type SubagentDto,
} from "@/definitions/subagent.defn";
import type { Cradle } from "@/server/cradle";
import type { Transaction } from "@/server/database/database";
import { deskMessageTable } from "@/server/database/message.schema";
import {
  fenceTag,
  renderMessage,
  stampLine,
} from "@/server/messages/renderMessage";
import { poolModel } from "@/server/models/pools";
import type { AgentError, AgentRow } from "@/server/services/AgentService";
import type { AgentSessionError } from "@/server/services/AgentSessionService";
import type { AttachmentLinkError } from "@/server/services/AttachmentService";
import { administers } from "@/server/services/scopeAuthority";

type Deps = Pick<
  Cradle,
  | "agentSessions"
  | "agents"
  | "agentExtensions"
  | "runner"
  | "logger"
  | "database"
  | "integrations"
  | "attachments"
>;

export type DeskError =
  | AgentSessionError
  | Extract<AgentError, { type: "AGENT_NOT_FOUND" }>
  | { type: "AGENT_ARCHIVED" };

export type DeskSendError =
  | DeskError
  | { type: "QUOTE_NOT_READABLE"; ids: MessageId[] }
  | AttachmentLinkError;

export type SubagentError = DeskError | { type: "SUBAGENT_NOT_FOUND" };

export type DeskMessage = {
  content: string;
  /** Sending the same request ID again returns the first submission. */
  requestId: string;
  from: DeskMessageSender;
  quotes?: number[] | undefined;
  /** Uploads of the sending user. Only users attach files. */
  attachmentIds?: string[] | undefined;
  delivery?: DeskDelivery | undefined;
};

const MAX_QUOTE_DEPTH = 10;
const MAX_QUOTE_BLOCKS = 50;

/** The desk of each agent: its one main session, where messages to the agent land. */
export class DeskService {
  readonly #configured = new Set<string>();

  constructor(private readonly deps: Deps) {}

  async session(agentId: string): Promise<Result<AgentRow, DeskError>> {
    const agent = await this.deps.agents.get(agentId);
    if (agent.isErr()) return err({ type: "AGENT_NOT_FOUND" });
    const opened = await this.#open(agent.value);
    return opened.map(() => agent.value);
  }

  async send(
    agentId: string,
    message: DeskMessage,
  ): Promise<
    Result<{ submissionId: number; messageId: MessageId }, DeskSendError>
  > {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    if (agent.value.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    const quoteIds = [...new Set(message.quotes ?? [])];
    if (message.from.type === "agent" && quoteIds.length > 0) {
      const unreadable = await this.#unreadable(message.from.agentId, quoteIds);
      if (unreadable.length > 0) {
        return err({
          type: "QUOTE_NOT_READABLE",
          ids: unreadable.map(formatMessageId),
        });
      }
    }
    const uploads =
      message.from.type === "user"
        ? await this.deps.attachments.ownUploads(
            message.from.userId,
            message.attachmentIds ?? [],
          )
        : ok([]);
    if (uploads.isErr()) return err(uploads.error);
    let context = await this.#context(message.from, quoteIds);
    let row = await this.#record(
      agentId,
      message,
      quoteIds,
      context.quotes,
      uploads.value,
    );
    let files = uploads.value;
    if (!row) {
      row = await this.recorded(agentId, message.requestId);
      if (!row)
        throw new Error("A desk message vanished after a conflicting insert");
      if (row.sender.type === "external" && row.sender.linked) {
        const submitted = await this.deps.agentSessions.submissionForRequest(
          agent.value.deskSessionId,
          message.requestId,
        );
        if (submitted.isErr()) return err(submitted.error);
        if (submitted.value !== undefined)
          return this.#finishSend(
            agentId,
            formatMessageId(row.id),
            ok({ submissionId: submitted.value }),
          );
      }
      context = await this.#context(row.sender, row.quoteIds);
      files =
        (await this.deps.attachments.forMessages([row.id])).get(row.id) ?? [];
      const original = { from: row.sender, text: row.text };
      const { id, sender } = row;
      await this.deps.database.transaction(async (tx) => {
        await this.#recheck(tx, [original, ...context.quotes]);
        if (sender !== original.from) {
          await tx
            .update(deskMessageTable)
            .set({ sender: original.from, text: original.text })
            .where(eq(deskMessageTable.id, id));
        }
      });
      row.sender = original.from;
      row.text = original.text;
    }
    const { quotes, addresses, role } = context;
    const id = formatMessageId(row.id);
    const data = {
      id,
      from: row.sender,
      text: row.text,
      sentAt: row.sentAt.toISOString(),
      quotes,
      ...(files.length === 0 ? {} : { attachments: files }),
    } satisfies DeskMessageData;
    const sent = await this.deps.agentSessions.send(agent.value.deskSessionId, {
      content: renderMessage({
        id,
        from: data.from,
        stamp: stampLine(id, data.from, role, row.sentAt, addresses),
        text: data.text,
        attachments: files,
        quotes,
        addresses,
        tag: fenceTag(),
      }),
      requestId: message.requestId,
      entry: { kind: DESK_MESSAGE_KIND, data },
      whenBusy: message.delivery ?? "steer",
    });
    return this.#finishSend(agentId, id, sent);
  }

  async #finishSend(
    agentId: string,
    id: MessageId,
    sent: Result<{ submissionId: SubmissionId }, AgentSessionError>,
  ): Promise<
    Result<{ submissionId: number; messageId: MessageId }, DeskSendError>
  > {
    const after = await this.deps.agents.get(agentId);
    if (after.isOk() && after.value.archivedAt !== null) {
      await this.stopDesk(after.value);
      return err({ type: "AGENT_ARCHIVED" });
    }
    return sent.map(({ submissionId }) => ({ submissionId, messageId: id }));
  }

  async #context(from: DeskMessageSender, ids: number[]) {
    const quotes = await this.#quotes(ids);
    const addresses = await this.deps.agents.addresses([
      from,
      ...quotes.map((quote) => quote.from),
    ]);
    const sender =
      from.type === "agent"
        ? await this.deps.agents.get(from.agentId)
        : undefined;
    return { quotes, addresses, role: sender?.isOk() ? sender.value.role : "" };
  }

  async #recheck(
    tx: Transaction,
    messages: Pick<QuotedMessage, "from" | "text">[],
  ) {
    const accounts = messages.flatMap(({ from }) =>
      from.type === "external" && from.linked ? [from.externalUser.id] : [],
    );
    if (accounts.length === 0) return;
    const rows = await this.deps.integrations.commentLinks(tx, accounts);
    for (const message of messages) {
      const from = message.from;
      if (from.type !== "external" || !from.linked) continue;
      if (
        rows.some(
          (row) =>
            row.kind === from.kind &&
            row.externalUserId === from.externalUser.id &&
            row.userId === from.human?.userId &&
            row.link === from.linked?.link,
        )
      )
        continue;
      const { linked: stale, ...external } = from;
      message.from = external;
      message.text += "\n\n" + stale.context;
    }
  }

  async #record(
    agentId: string,
    message: DeskMessage,
    quoteIds: number[],
    quotes: QuotedMessage[],
    attachments: readonly AttachmentDto[],
  ) {
    return this.deps.database.transaction(async (tx) => {
      const original = { from: message.from, text: message.content };
      await this.#recheck(tx, [original, ...quotes]);
      const [row] = await tx
        .insert(deskMessageTable)
        .values({
          recipientAgentId: agentId,
          senderAgentId:
            message.from.type === "agent" ? message.from.agentId : null,
          sender: original.from,
          text: original.text,
          quoteIds,
          requestId: message.requestId,
          sentAt: new Date(),
        })
        .onConflictDoNothing({
          target: [
            deskMessageTable.recipientAgentId,
            deskMessageTable.requestId,
          ],
        })
        .returning();
      if (row !== undefined) {
        await this.deps.attachments.link(tx, row.id, attachments);
      }
      return row;
    });
  }

  async recorded(
    agentId: string,
    requestId: string,
  ): Promise<typeof deskMessageTable.$inferSelect | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(deskMessageTable)
      .where(
        and(
          eq(deskMessageTable.recipientAgentId, agentId),
          eq(deskMessageTable.requestId, requestId),
        ),
      );
    return row;
  }

  async #unreadable(agentId: string, ids: number[]): Promise<number[]> {
    const result = await this.deps.database.execute<{ id: string | number }>(
      sql`
        WITH RECURSIVE seen(id, quote_ids) AS (
          SELECT id, quote_ids FROM desk_message
          WHERE recipient_agent_id = ${agentId} OR sender_agent_id = ${agentId}
          UNION
          SELECT m.id, m.quote_ids FROM desk_message m
          JOIN seen s ON m.id = ANY(s.quote_ids)
        )
        SELECT id FROM seen WHERE id = ANY(${bigintArray(ids)})
      `,
    );
    const readable = new Set(result.rows.map((row) => Number(row.id)));
    return ids.filter((id) => !readable.has(id));
  }

  async #quotes(ids: number[]): Promise<QuotedMessage[]> {
    const rows = new Map<number, typeof deskMessageTable.$inferSelect>();
    const quotes: QuotedMessage[] = [];
    const seen = new Set<number>();
    const visit = async (
      level: number[],
      quotedIn: number | null,
      depth: number,
    ): Promise<void> => {
      const missing = level.filter((id) => !rows.has(id) && !seen.has(id));
      if (missing.length > 0) {
        const loaded = await this.deps.database
          .select()
          .from(deskMessageTable)
          .where(inArray(deskMessageTable.id, missing));
        for (const row of loaded) rows.set(row.id, row);
      }
      for (const id of level) {
        if (quotes.length >= MAX_QUOTE_BLOCKS) return;
        const row = rows.get(id);
        if (row === undefined || seen.has(id)) continue;
        seen.add(id);
        quotes.push({
          id: formatMessageId(id),
          from: row.sender,
          sentAt: row.sentAt.toISOString(),
          text: row.text,
          ...(quotedIn === null ? {} : { quotedIn: formatMessageId(quotedIn) }),
        });
        if (depth < MAX_QUOTE_DEPTH && row.quoteIds.length > 0) {
          await visit(row.quoteIds, id, depth + 1);
        }
      }
    };
    await visit(ids, null, 1);
    const attachments = await this.deps.attachments.forMessages([...seen]);
    return quotes.map((quote) => {
      const files = attachments.get(Number(quote.id.slice(1)));
      return files === undefined ? quote : { ...quote, attachments: files };
    });
  }

  async updates(
    agentId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<DeskUpdate>, DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    const updates = await this.deps.agentSessions.updates(
      agent.value.deskSessionId,
      signal,
    );
    return updates.map(deskUpdates);
  }

  async history(
    agentId: string,
    before: number,
  ): Promise<Result<ConversationHistory, DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    return this.deps.agentSessions.history(
      agent.value.deskSessionId,
      before as EntryId,
      HISTORY_PAGE_SIZE,
    );
  }

  async settled(
    agentId: string,
    submissionId: number,
  ): Promise<Result<SettledSubmissionRecord, DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    return this.deps.agentSessions.settled(
      agent.value.deskSessionId,
      submissionId as SubmissionId,
    );
  }

  async queued(
    agentId: string,
  ): Promise<Result<DeskQueuedMessage[], DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    const queued = await this.deps.agentSessions.queued(
      agent.value.deskSessionId,
    );
    return queued.map((items) => items.map(toQueuedMessage));
  }

  /** Stop the agent's current answer and withdraw its queued messages. */
  async stop(agentId: string): Promise<Result<DeskQueuedMessage[], DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    const stopped = await this.deps.agentSessions.stop(
      agent.value.deskSessionId,
    );
    return stopped.map((withdrawn) =>
      withdrawn.filter(isFromDesk).map(toQueuedMessage),
    );
  }

  async subagents(agentId: string): Promise<Result<SubagentDto[], DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    return this.deps.agentSessions.subagents(agent.value.deskSessionId);
  }

  async subagentUpdates(
    agentId: string,
    conversationId: number,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<DeskUpdate>, SubagentError>> {
    const subagent = await this.#subagent(agentId, conversationId);
    if (subagent.isErr()) return err(subagent.error);
    const updates = await this.deps.agentSessions.updates(
      subagent.value,
      signal,
      conversationId as ConversationId,
    );
    return updates.map(deskUpdates);
  }

  async subagentHistory(
    agentId: string,
    conversationId: number,
    before: number,
  ): Promise<Result<ConversationHistory, SubagentError>> {
    const subagent = await this.#subagent(agentId, conversationId);
    if (subagent.isErr()) return err(subagent.error);
    return this.deps.agentSessions.history(
      subagent.value,
      before as EntryId,
      HISTORY_PAGE_SIZE,
      conversationId as ConversationId,
    );
  }

  async stopSubagent(
    agentId: string,
    conversationId: number,
  ): Promise<Result<void, SubagentError>> {
    const subagent = await this.#subagent(agentId, conversationId);
    if (subagent.isErr()) return err(subagent.error);
    return this.deps.agentSessions.stopConversation(
      subagent.value,
      conversationId as ConversationId,
    );
  }

  async #subagent(
    agentId: string,
    conversationId: number,
  ): Promise<Result<string, SubagentError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    const sessionId = agent.value.deskSessionId;
    const subagents = await this.deps.agentSessions.subagents(sessionId);
    if (subagents.isErr()) return err(subagents.error);
    return subagents.value.some(
      (subagent) => subagent.conversationId === conversationId,
    )
      ? ok(sessionId)
      : err({ type: "SUBAGENT_NOT_FOUND" });
  }

  async applySettings(agent: AgentRow): Promise<void> {
    this.#configured.delete(agent.deskSessionId);
    if (agent.archivedAt !== null) return;
    const opened = await this.#open(agent);
    if (opened.isErr()) {
      this.deps.logger.warn(
        { agentId: agent.id, error: opened.error },
        "Could not apply the settings of an agent's desk",
      );
    }
  }

  async stopDesk(agent: AgentRow): Promise<void> {
    const sessionId = agent.deskSessionId;
    const stopped = await this.deps.agentSessions.stop(sessionId, {
      background: true,
    });
    if (stopped.isErr() && stopped.error.type === "SESSION_LOCKED") {
      this.deps.logger.warn(
        { agentId: agent.id },
        "Could not stop the desk of an archived agent another process holds",
      );
    }
    await this.deps.agentSessions.closeSession(sessionId);
    this.#configured.delete(sessionId);
    await this.deps.runner.stop(agent.id);
  }

  async #open(agent: AgentRow): Promise<Result<void, AgentSessionError>> {
    const sessionId = agent.deskSessionId;
    const opened = await this.deps.agentSessions.open(sessionId, {
      owner: agent.id,
    });
    if (
      opened.isErr() ||
      this.#configured.has(sessionId) ||
      agent.archivedAt !== null
    ) {
      return opened;
    }
    const {
      agent: agentTools,
      machineNotices,
      shutdown,
      skills,
      skillsManage,
      skillsAdminister,
      docs,
      manageScope,
      administer,
      integrationSettings,
      connections,
      connectionsAdminister,
      subagents,
      secrets,
      secretsAdminister,
      reminders,
      triggers,
      triggersAdminister,
      modelsAdminister,
      integrations,
      objects,
    } = this.deps.agentExtensions;
    const kinds = await this.deps.integrations.kindsFor(agent);
    const integrationExtensions = kinds.flatMap((kind) => {
      const extension = integrations.get(kind);
      return extension === undefined ? [] : [extension];
    });
    if (integrationExtensions.length > 0) integrationExtensions.push(objects);
    const configured = await this.deps.agentSessions.configure(sessionId, {
      model: poolModel(agent.poolId),
      extensions: [
        ...(agent.managesScope
          ? [
              CodingTools,
              agentTools,
              machineNotices,
              shutdown,
              skills,
              skillsManage,
              docs,
              manageScope,
              secrets,
              connections,
              subagents,
              reminders,
              triggers,
            ]
          : [
              CodingTools,
              agentTools,
              machineNotices,
              shutdown,
              skills,
              docs,
              secrets,
              connections,
              subagents,
              reminders,
              triggers,
            ]),
        ...(administers(agent)
          ? [
              administer,
              ...(agent.managesScope ? [] : [skillsManage, manageScope]),
              skillsAdminister,
              secretsAdminister,
              triggersAdminister,
              modelsAdminister,
              connectionsAdminister,
              integrationSettings,
            ]
          : []),
        ...integrationExtensions,
      ],
    });
    if (configured.isOk()) this.#configured.add(sessionId);
    return configured;
  }
}

function isFromDesk(item: QueuedInput): boolean {
  return item.entry?.kind !== SUBAGENT_REPORT_KIND;
}

function toQueuedMessage(item: QueuedInput): DeskQueuedMessage {
  const data =
    item.entry?.kind === DESK_MESSAGE_KIND
      ? DeskMessageData.safeParse(item.entry.data).data
      : undefined;
  return {
    submissionId: item.submissionId,
    text: messageBody(item.text, data),
    delivery: item.delivery,
    ...(data === undefined ? {} : { data }),
  };
}

async function* deskUpdates(
  updates: AsyncGenerator<AgentSessionUpdate>,
): AsyncGenerator<DeskUpdate> {
  try {
    for await (const update of updates) {
      yield {
        ...update,
        queue: update.queue.filter(isFromDesk).map(toQueuedMessage),
      };
    }
  } finally {
    await updates.return(undefined);
  }
}

function bigintArray(ids: number[]) {
  return sql`${`{${ids.map(String).join(",")}}`}::bigint[]`;
}
