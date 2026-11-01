import type { ConversationId } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { err, ok, type Result } from "neverthrow";

import { LEAD_SLUG } from "@/definitions/agent.defn";
import type {
  AgentSessionEvent,
  QueuedInput,
} from "@/definitions/agentSession.defn";
import {
  DESK_MESSAGE_KIND,
  DeskMessageData,
  type DeskEvent,
  type DeskMessageSender,
  type DeskQueuedMessage,
  withoutPrefix,
} from "@/definitions/desk.defn";
import {
  SUBAGENT_REPORT_KIND,
  type SubagentDto,
} from "@/definitions/subagent.defn";
import type { Cradle } from "@/server/cradle";
import { tierModel } from "@/server/models/tiers";
import type { AgentError, AgentRow } from "@/server/services/AgentService";
import type { AgentSessionError } from "@/server/services/AgentSessionService";

type Deps = Pick<
  Cradle,
  "agentSessions" | "agents" | "agentExtensions" | "runner" | "logger"
>;

export type DeskError =
  | AgentSessionError
  | Extract<AgentError, { type: "AGENT_NOT_FOUND" | "AGENT_ARCHIVED" }>;

export type SubagentError = DeskError | { type: "SUBAGENT_NOT_FOUND" };

export type DeskMessage = {
  content: string;
  /** Sending the same request ID again returns the first submission. */
  requestId: string;
  from: DeskMessageSender;
};

/**
 * The desk of each agent: its one main session. Messages to the agent land on
 * its desk and wait for its next turn.
 */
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
  ): Promise<Result<{ submissionId: number }, DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    if (agent.value.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    const prefix = await this.#senderLine(message.from);
    const data = {
      from: message.from,
      sentAt: new Date().toISOString(),
      prefix,
    } satisfies DeskMessageData;
    const sent = await this.deps.agentSessions.send(agent.value.deskSessionId, {
      content: `${prefix}\n\n${message.content}`,
      requestId: message.requestId,
      entry: { kind: DESK_MESSAGE_KIND, data },
    });
    const after = await this.deps.agents.get(agentId);
    if (after.isOk() && after.value.archivedAt !== null) {
      await this.stopDesk(after.value);
      return err({ type: "AGENT_ARCHIVED" });
    }
    return sent;
  }

  async events(
    agentId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<DeskEvent[]>, DeskError>> {
    const agent = await this.session(agentId);
    if (agent.isErr()) return err(agent.error);
    const events = await this.deps.agentSessions.events(
      agent.value.deskSessionId,
      signal,
    );
    return events.map(deskEvents);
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

  async subagentEvents(
    agentId: string,
    conversationId: number,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<DeskEvent[]>, SubagentError>> {
    const subagent = await this.#subagent(agentId, conversationId);
    if (subagent.isErr()) return err(subagent.error);
    const events = await this.deps.agentSessions.events(
      subagent.value,
      signal,
      conversationId as ConversationId,
    );
    return events.map(deskEvents);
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

  async #senderLine(from: DeskMessageSender): Promise<string> {
    switch (from.type) {
      case "user":
        return `[message from ${personName(from.name)}]`;
      case "agent": {
        const sender = await this.deps.agents.get(from.agentId);
        const role = sender.isOk() ? sender.value.role : "";
        return `[message from ${from.name} (@${from.slug})${role === "" ? "" : `, ${role}`}]`;
      }
      case "trigger":
        return `[trigger ${from.name}]`;
    }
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
      memory,
      skills,
      lead,
      subagents,
      secrets,
      secretsLead,
      triggers,
    } = this.deps.agentExtensions;
    const configured = await this.deps.agentSessions.configure(sessionId, {
      model: tierModel(agent.tier),
      extensions:
        agent.slug === LEAD_SLUG
          ? [
              CodingTools,
              agentTools,
              memory,
              skills,
              lead,
              secrets,
              secretsLead,
              subagents,
              triggers,
            ]
          : [
              CodingTools,
              agentTools,
              memory,
              skills,
              secrets,
              subagents,
              triggers,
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
    text: withoutPrefix(item.text, data?.prefix),
    ...(data === undefined ? {} : { data }),
  };
}

async function* deskEvents(
  batches: AsyncGenerator<AgentSessionEvent[]>,
): AsyncGenerator<DeskEvent[]> {
  try {
    for await (const batch of batches) {
      yield batch.map((event) =>
        event.type === "queue"
          ? {
              type: "queue",
              items: event.items.filter(isFromDesk).map(toQueuedMessage),
            }
          : event,
      );
    }
  } finally {
    await batches.return(undefined);
  }
}

function personName(name: string): string {
  const cleaned = name
    .replace(/[[\]\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replaceAll("(@", "(")
    .trim();
  return cleaned === "" ? "a user" : cleaned;
}
