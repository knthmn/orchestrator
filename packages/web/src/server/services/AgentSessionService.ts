import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type AgentEvent,
  type Conversation,
  createRegistry,
  Harness,
  type SubmissionId,
  watchEvents,
} from "@earendil-works/pi-durable";
import { eq, ne } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import {
  durableSessionTable,
  durableTaskTable,
} from "@/server/database/durable.schema";
import { tierModel } from "@/server/models/tiers";
import type { DurableStorageOpenError } from "@/server/services/DurableStorageService";

type Deps = Pick<
  Cradle,
  "database" | "logger" | "durableStorage" | "modelTiers"
>;

export type AgentSessionError =
  | { type: "SESSION_NOT_FOUND" }
  | DurableStorageOpenError;

export type AgentSessionInput = {
  content: string;
  requestId?: string | undefined;
};

type OpenSession = {
  harness: Harness;
  root: Conversation;
  closing: Promise<unknown>;
};

const context = BACKGROUND_CONTEXT;
const RESUME_RETRY_MS = 30_000;

export class AgentSessionService {
  readonly #sessions = new Map<
    string,
    Promise<Result<OpenSession, AgentSessionError>>
  >();
  readonly #registry = createRegistry();
  #resuming: Promise<void> | undefined;
  #retryResumeAt = 0;

  constructor(private readonly deps: Deps) {}

  async create(): Promise<string> {
    const sessionId = randomUUID();
    const opened = await this.#open(sessionId);
    if (opened.isErr()) {
      throw new Error(`New agent session ${sessionId} is locked`);
    }
    return sessionId;
  }

  async send(
    sessionId: string,
    input: AgentSessionInput,
  ): Promise<Result<{ submissionId: SubmissionId }, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const submission = await opened.value.root.submit(
      {
        type: "input",
        content: input.content,
        ...(input.requestId === undefined
          ? {}
          : { requestId: input.requestId }),
      },
      context,
    );
    return ok({ submissionId: submission.id });
  }

  async events(
    sessionId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<AsyncGenerator<AgentEvent[]>, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const { harness, root } = opened.value;
    const stream = await watchEvents(harness, root.id, context);
    return ok(eventBatches(stream, signal));
  }

  resumeInterruptedIfDue(): Promise<void> {
    if (this.#resuming === undefined && Date.now() >= this.#retryResumeAt) {
      this.#resuming = this.resumeInterrupted().then(
        (complete) => {
          if (!complete) this.#retryResumeLater();
        },
        (error: unknown) => {
          this.deps.logger.error(
            { err: error },
            "The agent sessions did not resume",
          );
          this.#retryResumeLater();
        },
      );
    }
    return this.#resuming ?? Promise.resolve();
  }

  #rescanSoon() {
    this.#resuming = undefined;
    this.#retryResumeAt = 0;
  }

  #retryResumeLater() {
    this.#resuming = undefined;
    this.#retryResumeAt = Date.now() + RESUME_RETRY_MS;
  }

  async resumeInterrupted(): Promise<boolean> {
    const rows = await this.deps.database
      .selectDistinct({ id: durableSessionTable.id })
      .from(durableSessionTable)
      .innerJoin(
        durableTaskTable,
        eq(durableTaskTable.sessionKey, durableSessionTable.key),
      )
      .where(ne(durableTaskTable.status, "terminal"));
    this.deps.logger.info(
      { sessions: rows.length },
      "Resuming interrupted agent sessions",
    );
    const resumed = await Promise.all(
      rows.map(async ({ id }) => {
        try {
          const opened = await this.#open(id);
          if (opened.isOk()) return true;
          this.deps.logger.warn(
            { sessionId: id },
            "Could not resume an agent session another process holds",
          );
        } catch (error) {
          this.deps.logger.error(
            { err: error, sessionId: id },
            "Could not resume an agent session",
          );
        }
        return false;
      }),
    );
    return resumed.every(Boolean);
  }

  async close(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    await Promise.all(
      sessions.map(async (session) => {
        const opened = await session.catch(() => undefined);
        if (opened?.isOk() === true) {
          await opened.value.harness.close(context);
        }
      }),
    );
  }

  async #existing(
    sessionId: string,
  ): Promise<Result<OpenSession, AgentSessionError>> {
    if (!this.#sessions.has(sessionId)) {
      const [session] = await this.deps.database
        .select({ key: durableSessionTable.key })
        .from(durableSessionTable)
        .where(eq(durableSessionTable.id, sessionId));
      if (session === undefined) return err({ type: "SESSION_NOT_FOUND" });
    }
    return this.#open(sessionId);
  }

  #open(sessionId: string): Promise<Result<OpenSession, AgentSessionError>> {
    const existing = this.#sessions.get(sessionId);
    if (existing !== undefined) return existing;
    const opening = this.#openHarness(sessionId);
    this.#sessions.set(sessionId, opening);
    const forget = () => {
      if (this.#sessions.get(sessionId) === opening) {
        this.#sessions.delete(sessionId);
      }
    };
    opening.then((opened) => {
      if (opened.isErr()) forget();
      else void opened.value.closing.then(forget);
    }, forget);
    return opening;
  }

  async #openHarness(
    sessionId: string,
  ): Promise<Result<OpenSession, AgentSessionError>> {
    const storage = await this.deps.durableStorage.open(sessionId);
    if (storage.isErr()) return err(storage.error);
    let harness: Harness;
    try {
      harness = await Harness.open(
        storage.value,
        {
          models: await this.deps.modelTiers.models(),
          registry: this.#registry,
          identity: { attribution: null },
        },
        context,
      );
    } catch (error) {
      await storage.value.close(context).catch(() => undefined);
      throw error;
    }
    let root: Conversation;
    try {
      root = await harness.root(context, {
        agent: { model: tierModel("medium") },
      });
    } catch (error) {
      await harness.close(context).catch(() => undefined);
      throw error;
    }
    void storage.value.failed
      .then(() => {
        this.#rescanSoon();
        return harness.close(context);
      })
      .catch(() => undefined);
    void harness.closed.then((end) => {
      if (end.reason === "failed") {
        this.#rescanSoon();
        this.deps.logger.error(
          { err: end.error, sessionId },
          "An agent session failed",
        );
      }
    });
    harness.resume();
    const closing = Promise.race([storage.value.failed, harness.closed]);
    return ok({ harness, root, closing });
  }
}

type PendingBatch = { events: AgentEvent[]; delivered: () => void };

async function* eventBatches(
  stream: Awaited<ReturnType<typeof watchEvents>>,
  signal: AbortSignal | undefined,
): AsyncGenerator<AgentEvent[]> {
  const queue: PendingBatch[] = [
    { events: [stream.snapshot], delivered: () => undefined },
  ];
  let ended = false;
  let wake: (() => void) | undefined;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  stream.start(
    (events) =>
      new Promise<void>((delivered) => {
        queue.push({ events: [...events], delivered });
        notify();
      }),
  );
  void stream.closed.then(() => {
    ended = true;
    notify();
  });
  const stop = () => {
    void stream.stop();
  };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      const batch = queue.shift();
      if (batch !== undefined) {
        yield batch.events;
        batch.delivered();
        continue;
      }
      if (ended || signal?.aborted === true) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    for (const batch of queue.splice(0)) batch.delivered();
    await stream.stop();
  }
}
