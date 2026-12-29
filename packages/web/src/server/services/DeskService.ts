import type { Context } from "@earendil-works/chord/context";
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
import type {
  AttachmentDto,
  MessageAttachment,
} from "@/definitions/attachment.defn";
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
import { deskMessageTable } from "@/server/database/message.schema";
import {
  fenceTag,
  type AgentAddresses,
  renderMessage,
  stampLine,
} from "@/server/messages/renderMessage";
import { poolModel } from "@/server/models/pools";
import type { AgentError, AgentRow } from "@/server/services/AgentService";
import type { AgentSessionError } from "@/server/services/AgentSessionService";
import type {
  AgentFileError,
  AttachmentLinkError,
  StoredFile,
} from "@/server/services/AttachmentService";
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
  | AttachmentLinkError
  | AgentFileError
  | { type: "NOT_DELIVERED"; messageId: MessageId };

export type DeskSent = {
  submissionId: number;
  messageId: MessageId;
  text: string;
  quotes: MessageId[];
  attachments: MessageAttachment[];
  notShared: { messageId: MessageId; name: string }[];
};

export type SubagentError = DeskError | { type: "SUBAGENT_NOT_FOUND" };

export type DeskMessage = {
  content: string;
  /** Sending the same request ID again returns the first submission. */
  requestId: string;
  from: DeskMessageSender;
  quotes?: number[] | undefined;
  attachmentIds?: string[] | undefined;
  files?: string[] | undefined;
  delivery?: DeskDelivery | undefined;
};

const MAX_QUOTE_DEPTH = 10;
const MAX_QUOTE_BLOCKS = 50;

/** The desk of each agent: its one main session, where messages to the agent land. */
class FilesRefused extends Error {
  constructor(readonly refusal: AgentFileError) {
    super(refusal.reason);
  }
}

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
    context?: Context,
  ): Promise<Result<DeskSent, DeskSendError>> {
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
    const recorded = await this.#recordWithFiles(
      agentId,
      message,
      quoteIds,
      context,
    );
    if (recorded.isErr()) return err(recorded.error);
    const row = recorded.value;
    const id = formatMessageId(row.id);
    const notDelivered = (error: unknown) => {
      this.deps.logger.error(
        { err: error, agentId, messageId: id },
        "Could not deliver a recorded message",
      );
      return err({ type: "NOT_DELIVERED" as const, messageId: id });
    };
    try {
      const sent = await this.#deliver(agent.value, message, row);
      const failed =
        sent.isErr() &&
        sent.error.type !== "AGENT_ARCHIVED" &&
        message.from.type === "agent";
      return failed ? notDelivered(sent.error) : sent;
    } catch (error) {
      if (message.from.type !== "agent") throw error;
      return notDelivered(error);
    }
  }

  async #deliver(
    agent: AgentRow,
    message: DeskMessage,
    row: typeof deskMessageTable.$inferSelect,
  ): Promise<Result<DeskSent, DeskSendError>> {
    const id = formatMessageId(row.id);
    const files =
      (await this.deps.attachments.forMessages([row.id])).get(row.id) ?? [];
    await this.deps.attachments.share(
      agent.id,
      files.map((file) => file.id),
    );
    const quotes = await this.#quotes(agent.id, row.quoteIds);
    const data = {
      id,
      from: row.sender,
      sentAt: row.sentAt.toISOString(),
      text: row.text,
      quotes,
      ...(files.length === 0 ? {} : { attachments: files }),
    } satisfies DeskMessageData;
    const addresses = await this.deps.agents.addresses([
      row.sender,
      ...quotes.map((quote) => quote.from),
      ...[files, ...quotes.map((quote) => quote.attachments ?? [])]
        .flat()
        .flatMap((file) => (file.origin === undefined ? [] : [file.origin])),
    ]);
    const sent = await this.deps.agentSessions.send(agent.deskSessionId, {
      content: renderMessage({
        id,
        stamp: await this.#stampLine(id, row.sender, row.sentAt, addresses),
        text: row.text,
        attachments: files,
        quotes,
        addresses,
        tag: fenceTag(),
      }),
      requestId: message.requestId,
      entry: { kind: DESK_MESSAGE_KIND, data },
      whenBusy: message.delivery ?? "steer",
    });
    const after = await this.deps.agents.get(agent.id);
    if (after.isOk() && after.value.archivedAt !== null) {
      await this.stopDesk(after.value);
      return err({ type: "AGENT_ARCHIVED" });
    }
    return sent.map(({ submissionId }) => ({
      submissionId,
      messageId: id,
      text: row.text,
      quotes: row.quoteIds.map(formatMessageId),
      attachments: files,
      notShared: quotes.flatMap((quote) =>
        (quote.attachments ?? [])
          .filter((file) => file.notShared === true)
          .map((file) => ({ messageId: quote.id, name: file.name })),
      ),
    }));
  }

  async #recordWithFiles(
    agentId: string,
    message: DeskMessage,
    quoteIds: number[],
    context: Context | undefined,
  ): Promise<Result<typeof deskMessageTable.$inferSelect, DeskSendError>> {
    if (message.from.type === "user") {
      const uploads = await this.deps.attachments.ownUploads(
        message.from.userId,
        message.attachmentIds ?? [],
      );
      if (uploads.isErr()) return err(uploads.error);
      return (
        await this.#record(agentId, message, quoteIds, uploads.value)
      ).map(({ row }) => row);
    }
    if (message.from.type !== "agent" || (message.files ?? []).length === 0) {
      return (await this.#record(agentId, message, quoteIds, [])).map(
        ({ row }) => row,
      );
    }
    const existing = await this.recorded(agentId, message.requestId);
    if (existing !== undefined) return ok(existing);
    const files = await this.deps.attachments.fromAgent(
      message.from.agentId,
      message.files ?? [],
      context,
    );
    if (files.isErr()) return err(files.error);
    const { attachments, created } = files.value;
    const row = await this.#record(
      agentId,
      message,
      quoteIds,
      attachments,
      created,
    );
    if (row.isErr()) {
      await this.deps.attachments.discard(created);
      return err(row.error);
    }
    if (!row.value.inserted) await this.deps.attachments.discard(created);
    return ok(row.value.row);
  }

  async #record(
    agentId: string,
    message: DeskMessage,
    quoteIds: number[],
    attachments: readonly AttachmentDto[],
    created: readonly StoredFile[] = [],
  ): Promise<
    Result<
      { row: typeof deskMessageTable.$inferSelect; inserted: boolean },
      DeskSendError
    >
  > {
    const recording = this.deps.database.transaction(async (tx) => {
      const [row] = await tx
        .insert(deskMessageTable)
        .values({
          recipientAgentId: agentId,
          senderAgentId:
            message.from.type === "agent" ? message.from.agentId : null,
          sender: message.from,
          text: message.content,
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
        if (message.from.type === "agent") {
          const added = await this.deps.attachments.recordCreated(
            tx,
            message.from.agentId,
            created,
          );
          if (added.isErr()) throw new FilesRefused(added.error);
        }
        await this.deps.attachments.link(tx, row.id, attachments);
      }
      return row;
    });
    let inserted: Awaited<typeof recording>;
    try {
      inserted = await recording;
    } catch (error) {
      if (error instanceof FilesRefused) return err(error.refusal);
      throw error;
    }
    if (inserted !== undefined) return ok({ row: inserted, inserted: true });
    const [existing] = await this.deps.database
      .select()
      .from(deskMessageTable)
      .where(
        and(
          eq(deskMessageTable.recipientAgentId, agentId),
          eq(deskMessageTable.requestId, message.requestId),
        ),
      );
    if (existing === undefined) {
      throw new Error("A desk message vanished after a conflicting insert");
    }
    return ok({ row: existing, inserted: false });
  }

  async sentRequestId(
    senderId: string,
    recipientId: string,
    messageId: number,
  ): Promise<string | undefined> {
    const [row] = await this.deps.database
      .select({ requestId: deskMessageTable.requestId })
      .from(deskMessageTable)
      .where(
        and(
          eq(deskMessageTable.id, messageId),
          eq(deskMessageTable.senderAgentId, senderId),
          eq(deskMessageTable.recipientAgentId, recipientId),
        ),
      );
    return row?.requestId;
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

  async #quotes(agentId: string, ids: number[]): Promise<QuotedMessage[]> {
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
    const received = await this.deps.attachments.receivedIds(agentId, [
      ...new Set([...attachments.values()].flat().map((file) => file.id)),
    ]);
    return quotes.map((quote) => {
      const files = attachments.get(Number(quote.id.slice(1)));
      if (files === undefined) return quote;
      return {
        ...quote,
        attachments: files.map((file) =>
          received.has(file.id)
            ? file
            : {
                id: file.id,
                name: file.name,
                mimeType: file.mimeType,
                size: file.size,
                notShared: true as const,
              },
        ),
      };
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

  async #stampLine(
    id: MessageId,
    from: DeskMessageSender,
    sentAt: Date,
    addresses: AgentAddresses,
  ): Promise<string> {
    if (from.type !== "agent")
      return stampLine(id, from, "", sentAt, addresses);
    const sender = await this.deps.agents.get(from.agentId);
    return stampLine(
      id,
      from,
      sender.isOk() ? sender.value.role : "",
      sentAt,
      addresses,
    );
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
