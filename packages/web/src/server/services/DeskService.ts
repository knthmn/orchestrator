import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  AgentSessionEvent,
  QueuedInput,
} from "@/definitions/agentSession.defn";
import {
  type AgentName,
  DESK_MESSAGE_KIND,
  DeskMessageData,
  type DeskEvent,
  type DeskMessageSender,
  type DeskQueuedMessage,
} from "@/definitions/desk.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { AgentSessionError } from "@/server/services/AgentSessionService";

type Deps = Pick<Cradle, "database" | "agentSessions">;

export type DeskError = AgentSessionError;

type Desk = { agentId: string; sessionId: string };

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
  readonly #desks = new Map<AgentName, Desk>();

  constructor(private readonly deps: Deps) {}

  /** The agent's desk session ID. The first call creates the desk. */
  async session(agent: AgentName): Promise<Result<string, DeskError>> {
    const desk = await this.#desk(agent);
    const opened = await this.deps.agentSessions.open(desk.sessionId, {
      owner: desk.agentId,
    });
    if (opened.isErr()) return err(opened.error);
    return ok(desk.sessionId);
  }

  async send(
    agent: AgentName,
    message: DeskMessage,
  ): Promise<Result<{ submissionId: number }, DeskError>> {
    const sessionId = await this.session(agent);
    if (sessionId.isErr()) return err(sessionId.error);
    const data: DeskMessageData = {
      from: message.from,
      sentAt: new Date().toISOString(),
    };
    return this.deps.agentSessions.send(sessionId.value, {
      content: message.content,
      requestId: message.requestId,
      entry: { kind: DESK_MESSAGE_KIND, data },
    });
  }

  /** Stream the desk's events, as `AgentSessionService.events`. */
  async events(
    agent: AgentName,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<DeskEvent[]>, DeskError>> {
    const sessionId = await this.session(agent);
    if (sessionId.isErr()) return err(sessionId.error);
    const events = await this.deps.agentSessions.events(
      sessionId.value,
      signal,
    );
    return events.map(deskEvents);
  }

  /** Stop the agent's current answer and withdraw its queued messages. */
  async stop(
    agent: AgentName,
  ): Promise<Result<DeskQueuedMessage[], DeskError>> {
    const sessionId = await this.session(agent);
    if (sessionId.isErr()) return err(sessionId.error);
    const stopped = await this.deps.agentSessions.stop(sessionId.value);
    return stopped.map((withdrawn) => withdrawn.map(toQueuedMessage));
  }

  async #desk(agent: AgentName): Promise<Desk> {
    const known = this.#desks.get(agent);
    if (known !== undefined) return known;
    await this.deps.database
      .insert(agentTable)
      .values({ name: agent, deskSessionId: randomUUID() })
      .onConflictDoNothing({ target: agentTable.name });
    const [row] = await this.deps.database
      .select({ id: agentTable.id, deskSessionId: agentTable.deskSessionId })
      .from(agentTable)
      .where(eq(agentTable.name, agent));
    if (row === undefined) throw new Error(`The agent ${agent} is missing`);
    const desk = { agentId: row.id, sessionId: row.deskSessionId };
    this.#desks.set(agent, desk);
    return desk;
  }
}

function toQueuedMessage(item: QueuedInput): DeskQueuedMessage {
  const data =
    item.entry?.kind === DESK_MESSAGE_KIND
      ? DeskMessageData.safeParse(item.entry.data).data
      : undefined;
  return {
    submissionId: item.submissionId,
    text: item.text,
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
              items: event.items.map(toQueuedMessage),
            }
          : event,
      );
    }
  } finally {
    await batches.return(undefined);
  }
}
