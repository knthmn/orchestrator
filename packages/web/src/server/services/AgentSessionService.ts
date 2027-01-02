import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type AgentChange,
  type ConversationId,
  type Conversation,
  type ConversationView,
  type ConversationWatch,
  createRegistry,
  defineDoc,
  type EntryId,
  type EntryRecord,
  type EnvTarget,
  Harness,
  InboxDoc,
  type InboxState,
  type InputEntry,
  LiveDoc,
  type LiveState,
  ProviderDoc,
  type SettledSubmissionRecord,
  type SubmissionId,
  ToolTask,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { and, eq, exists, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type AgentSessionUpdate,
  type ChatLive,
  contentText,
  type ConversationHistory,
  type InputDelivery,
  type QueuedInput,
} from "@/definitions/agentSession.defn";
import {
  SUBAGENT_REPORT_KIND,
  type SubagentDto,
} from "@/definitions/subagent.defn";
import { listSubagents } from "@/server/agents/subagentExtension";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  durableSessionTable,
  durableSubmissionTable,
  durableTaskTable,
} from "@/server/database/durable.schema";
import { assertValidOwner } from "@/server/machines/paths";
import { AGENT_WORK_PATH } from "@/server/machines/Runner";
import { poolModel } from "@/server/models/pools";
import type { DurableStorageOpenError } from "@/server/services/DurableStorageService";
import { TIMED_OUT, within } from "@/server/within";

type Deps = Pick<
  Cradle,
  | "database"
  | "logger"
  | "durableStorage"
  | "modelPools"
  | "runner"
  | "agentExtensions"
>;

export type AgentSessionError =
  | { type: "SESSION_NOT_FOUND" }
  | DurableStorageOpenError;

const RECENT_ANSWERS = 200;

export type SessionActivity = {
  sessionId: string;
  working: boolean;
  subagentsWorking: boolean;
  failed: boolean;
  lastRunStartedAt: Date | undefined;
  lastRunEndedAt: Date | undefined;
};

export type AgentSessionInput = {
  content: string;
  requestId?: string | undefined;
  /** Place the input as this entry instead of `pi.user`. The model still sees `content`. */
  entry?: InputEntry | undefined;
  whenBusy?: InputDelivery | undefined;
};

export type AgentSessionOptions = {
  owner?: string | undefined;
};

type OpenSession = {
  harness: Harness;
  root: Conversation;
  closing: Promise<unknown>;
};

const context = BACKGROUND_CONTEXT;
const RESUME_RETRY_MS = 30_000;
const TOOL_POLL_MS = 50;
const LIVE_DOC_KIND = "pi.live";
const INBOX_DOC_KIND = "pi.inbox";

export const MachineDoc = defineDoc<{ owner: string }>({
  kind: "app.machine",
  version: 1,
  scope: "session",
  initial: () => ({ owner: "" }),
  checkpointWhen: () => true,
});

export class AgentSessionService {
  readonly #sessions = new Map<
    string,
    Promise<Result<OpenSession, AgentSessionError>>
  >();
  readonly #stopping = new Map<string, Promise<QueuedInput[]>>();
  readonly #recovering = new Set<Conversation>();
  readonly #registry = createRegistry();
  #closed = false;
  #resuming: Promise<void> | undefined;
  #retryResumeAt = 0;
  readonly #ownerChecked = new Set<string>();

  constructor(private readonly deps: Deps) {
    this.#registry.install(CodingTools);
    this.#registry.install(deps.agentExtensions.agent);
    this.#registry.install(deps.agentExtensions.machineNotices);
    this.#registry.install(deps.agentExtensions.shutdown);
    this.#registry.install(deps.agentExtensions.skills);
    this.#registry.install(deps.agentExtensions.skillsManage);
    this.#registry.install(deps.agentExtensions.skillsAdminister);
    this.#registry.install(deps.agentExtensions.docs);
    this.#registry.install(deps.agentExtensions.manageScope);
    this.#registry.install(deps.agentExtensions.administer);
    this.#registry.install(deps.agentExtensions.integrationSettings);
    this.#registry.install(deps.agentExtensions.connections);
    this.#registry.install(deps.agentExtensions.connectionsAdminister);
    this.#registry.install(deps.agentExtensions.subagents);
    this.#registry.install(deps.agentExtensions.secrets);
    this.#registry.install(deps.agentExtensions.secretsAdminister);
    this.#registry.install(deps.agentExtensions.reminders);
    this.#registry.install(deps.agentExtensions.triggers);
    this.#registry.install(deps.agentExtensions.triggersAdminister);
    this.#registry.install(deps.agentExtensions.modelsAdminister);
    for (const extension of deps.agentExtensions.integrations.values()) {
      this.#registry.install(extension);
    }
    this.#registry.install(deps.agentExtensions.objects);
  }

  async create(options: AgentSessionOptions = {}): Promise<string> {
    validateOptions(options);
    const sessionId = randomUUID();
    const opened = await this.#open(sessionId, options.owner);
    if (opened.isErr()) {
      throw new Error(`New agent session ${sessionId} is locked`);
    }
    return sessionId;
  }

  /** Open the session with this ID, and create it when it does not exist. */
  async open(
    sessionId: string,
    options: AgentSessionOptions = {},
  ): Promise<Result<void, AgentSessionError>> {
    validateOptions(options);
    const opened = await this.#open(sessionId, options.owner);
    if (opened.isErr()) return err(opened.error);
    const { owner } = options;
    if (owner !== undefined && !this.#ownerChecked.has(sessionId)) {
      await opened.value.root.commit(async (tx) => {
        const machine = await tx.doc(MachineDoc);
        if (machine.owner === "") machine.owner = owner;
      }, context);
      this.#ownerChecked.add(sessionId);
    }
    return ok(undefined);
  }

  async configure(
    sessionId: string,
    change: AgentChange,
  ): Promise<Result<void, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    await opened.value.root.configure(change, context);
    return ok(undefined);
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (session === undefined) return;
    this.#sessions.delete(sessionId);
    const opened = await session.catch(() => undefined);
    if (opened?.isOk() === true) await opened.value.harness.close(context);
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
        ...(input.entry === undefined ? {} : { entry: input.entry }),
        ...(input.whenBusy === undefined ? {} : { whenBusy: input.whenBusy }),
      },
      context,
    );
    return ok({ submissionId: submission.id });
  }

  async submissionForRequest(
    sessionId: string,
    requestId: string,
  ): Promise<Result<SubmissionId | undefined, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const { root } = opened.value;
    const submission = await root.commit(
      (tx) => tx.submissionByRequest(root.id, requestId),
      context,
    );
    return ok(submission?.id);
  }

  async settled(
    sessionId: string,
    submissionId: SubmissionId,
  ): Promise<Result<SettledSubmissionRecord, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const submission = await opened.value.harness.submission(
      submissionId,
      context,
    );
    if (submission === undefined) return err({ type: "SESSION_NOT_FOUND" });
    return ok(await submission.wait(context));
  }

  async queued(
    sessionId: string,
  ): Promise<Result<QueuedInput[], AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    return ok(await queuedInputs(opened.value.harness, opened.value.root));
  }

  /**
   * Stop the current answer. The answer keeps what it wrote so far, and the
   * queued inputs are withdrawn and returned. Inputs that arrive during the
   * stop are answered after it, except in a `background` stop. A subagent
   * report that arrives then is withdrawn, so that it does not start a run.
   * Overlapping stops share one stop and its result.
   */
  async stop(
    sessionId: string,
    options: { background?: boolean } = {},
  ): Promise<Result<QueuedInput[], AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const { root } = opened.value;
    if (options.background === true) {
      const { withdrawn } = await root.abort(context, { background: true });
      return ok(rootInputs(withdrawn, root));
    }
    let stopping = this.#stopping.get(sessionId);
    if (stopping === undefined) {
      stopping = this.#stopAnswer(sessionId, root).finally(() => {
        this.#stopping.delete(sessionId);
      });
      this.#stopping.set(sessionId, stopping);
    }
    return ok(await stopping);
  }

  async #stopAnswer(
    sessionId: string,
    root: Conversation,
  ): Promise<QueuedInput[]> {
    const { withdrawn } = await root.abort(context);
    try {
      await settleLateInputs(root);
    } catch (error) {
      this.deps.logger.error(
        { err: error, sessionId },
        "Could not handle the inputs that arrived during a stop",
      );
    }
    return rootInputs(withdrawn, root);
  }

  async subagents(
    sessionId: string,
  ): Promise<Result<SubagentDto[], AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const { harness, root } = opened.value;
    return ok(await listSubagents(harness, root.id, context));
  }

  async stopConversation(
    sessionId: string,
    conversationId: ConversationId,
  ): Promise<Result<void, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const conversation = await opened.value.harness.conversation(
      conversationId,
      context,
    );
    await conversation?.abort(context, { background: true });
    return ok(undefined);
  }

  /**
   * Stream a conversation of the session: the newest entries, then one update
   * per change. Ends when `signal` aborts or the session's Harness closes.
   */
  async updates(
    sessionId: string,
    signal: AbortSignal | undefined,
    conversationId?: ConversationId,
  ): Promise<Result<AsyncGenerator<AgentSessionUpdate>, AgentSessionError>> {
    const conversation = await this.#conversation(sessionId, conversationId);
    if (conversation.isErr()) return err(conversation.error);
    const watch = await conversation.value.watch(context);
    return ok(conversationUpdates(watch, signal));
  }

  async history(
    sessionId: string,
    before: EntryId,
    limit: number,
    conversationId?: ConversationId,
  ): Promise<Result<ConversationHistory, AgentSessionError>> {
    const conversation = await this.#conversation(sessionId, conversationId);
    if (conversation.isErr()) return err(conversation.error);
    if (before <= 1) return ok({ entries: [], hasEarlier: false });
    const page = await conversation.value.entries(
      { maxEntryId: (before - 1) as EntryId, order: "descending" },
      limit,
      undefined,
      context,
    );
    return ok({
      entries: [...page.items].reverse(),
      hasEarlier: page.next !== undefined,
    });
  }

  async #conversation(
    sessionId: string,
    conversationId: ConversationId | undefined,
  ): Promise<Result<Conversation, AgentSessionError>> {
    const opened = await this.#existing(sessionId);
    if (opened.isErr()) return err(opened.error);
    const { harness, root } = opened.value;
    const conversation =
      conversationId === undefined
        ? root
        : await harness.conversation(conversationId, context);
    if (conversation === undefined) return err({ type: "SESSION_NOT_FOUND" });
    return ok(conversation);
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
    const { database } = this.deps;
    const rows = await database
      .select({ id: durableSessionTable.id })
      .from(durableSessionTable)
      .leftJoin(
        agentTable,
        eq(agentTable.deskSessionId, durableSessionTable.id),
      )
      .where(
        or(
          exists(
            database
              .select({ id: durableTaskTable.id })
              .from(durableTaskTable)
              .where(
                and(
                  eq(durableTaskTable.sessionKey, durableSessionTable.key),
                  ne(durableTaskTable.status, "terminal"),
                ),
              ),
          ),
          and(
            isNull(agentTable.archivedAt),
            exists(
              database
                .select({ id: durableSubmissionTable.id })
                .from(durableSubmissionTable)
                .where(
                  and(
                    eq(
                      durableSubmissionTable.sessionKey,
                      durableSessionTable.key,
                    ),
                    eq(durableSubmissionTable.status, "queued"),
                  ),
                ),
            ),
          ),
        ),
      );
    if (this.#closed) return true;
    this.deps.logger.info(
      { sessions: rows.length },
      "Resuming interrupted agent sessions",
    );
    const resumed = await Promise.all(
      rows.map(async ({ id }) => {
        try {
          const opened = await this.#open(id);
          if (opened.isOk()) {
            void this.#settleInterruptedStop(id, opened.value);
            return true;
          }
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

  /** Deliver the inputs that a restart during a stop left queued. */
  async #settleInterruptedStop(
    sessionId: string,
    { root }: OpenSession,
  ): Promise<void> {
    if (this.#recovering.has(root)) return;
    this.#recovering.add(root);
    try {
      await root.waitForIdle(context);
      const [archived] = await this.deps.database
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(
          and(
            eq(agentTable.deskSessionId, sessionId),
            isNotNull(agentTable.archivedAt),
          ),
        );
      if (archived === undefined) await settleLateInputs(root);
    } catch (error) {
      if (!this.#sessions.has(sessionId)) return;
      this.deps.logger.error(
        { err: error, sessionId },
        "Could not handle the inputs that an interrupted stop left",
      );
      this.#retryResumeLater();
    } finally {
      this.#recovering.delete(root);
    }
  }

  async activity(sessionIds: readonly string[]): Promise<SessionActivity[]> {
    if (sessionIds.length === 0) return [];
    const generation = sql`task.session_key = root.key
      and task.conversation_id = root.conversation
      and task.kind = '"pi.generation"'`;
    const outcome = sql`task.record::jsonb->'state'->'outcome'`;
    const result = await this.deps.database.execute<{
      session_id: string;
      working: boolean;
      subagents_working: boolean;
      failed: boolean;
      run_started: string | null;
      run_ended: string | null;
    }>(sql`
      with root as (
        select s.id as session_id, s.key, min(c.id) as conversation
        from durable_session s
        join durable_conversation c on c.session_key = s.key
        where s.id in ${sessionIds}
          and c.owner_conversation_id is null
          and c.owner_task_id is null
        group by s.id, s.key
      ),
      ends as (
        select
          root.*,
          exists (
            select 1 from durable_submission submission
            where submission.session_key = root.key
              and submission.conversation_id = root.conversation
              and submission.status = 'placed'
          ) or exists (
            select 1 from durable_task task
            where ${generation} and task.status <> 'terminal'
          ) as working,
          exists (
            select 1 from durable_task task
            where task.session_key = root.key
              and task.conversation_id <> root.conversation
              and task.kind = '"pi.generation"'
              and task.status <> 'terminal'
          ) as subagents_working,
          coalesce(run_end.ids, '{}') as ids,
          run_end.last_outcome,
          run_end.last_ended
        from root
        left join lateral (
          select array_agg(answer) as ids
          from (
            select (submission.record::jsonb->>'answer')::bigint as answer
            from durable_submission submission
            where submission.session_key = root.key
              and submission.conversation_id = root.conversation
              and submission.status = 'done'
            order by submission.id desc
            limit ${RECENT_ANSWERS}
          ) recent
        ) answers on true
        left join lateral (
          select
            array_agg(ended.id order by ended.id desc) as ids,
            (array_agg(ended.outcome order by ended.id desc))[1] as last_outcome,
            (array_agg(ended.ended order by ended.id desc))[1] as last_ended
          from (
            select
              task.id,
              ${outcome}->>'status' as outcome,
              task.record::jsonb->>'endedAt' as ended
            from durable_task task
            where ${generation}
              and task.status = 'terminal'
              and (
                ${outcome}->>'status' <> 'completed'
                or (${outcome}->'result'->>'entryId')::bigint
                  = any(coalesce(answers.ids, '{}'))
              )
            order by task.id desc
            limit 2
          ) ended
        ) run_end on true
      )
      select
        ends.session_id,
        ends.working,
        ends.subagents_working,
        not ends.working
          and coalesce(ends.last_outcome not in ('completed', 'aborted'), false)
          as failed,
        (
          select min((task.record::jsonb->>'startedAt')::bigint)
          from durable_task task, (select ends.key, ends.conversation) root
          where ${generation}
            and task.id > coalesce(
              case when ends.working then ends.ids[1] else ends.ids[2] end,
              0
            )
            and (ends.working or task.id <= ends.ids[1])
        )::text as run_started,
        case when ends.working then null else ends.last_ended end as run_ended
      from ends
    `);
    return result.rows.map((row) => ({
      sessionId: row.session_id,
      working: row.working,
      subagentsWorking: row.subagents_working,
      failed: row.failed,
      lastRunStartedAt: toDate(row.run_started),
      lastRunEndedAt: toDate(row.run_ended),
    }));
  }

  async waitForTools(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    await Promise.all(
      [...this.#sessions.values()].map(async (session) => {
        const opened = await within(
          timeoutMs,
          session.catch(() => undefined),
        );
        if (opened === TIMED_OUT || opened?.isOk() !== true) return;
        const { harness } = opened.value;
        while (
          Date.now() < deadline &&
          (await within(deadline - Date.now(), runsTools(harness))) === true
        ) {
          await setTimeout(TOOL_POLL_MS);
        }
      }),
    );
  }

  async close(): Promise<void> {
    this.#closed = true;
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

  #open(
    sessionId: string,
    owner?: string,
  ): Promise<Result<OpenSession, AgentSessionError>> {
    const existing = this.#sessions.get(sessionId);
    if (existing !== undefined) return existing;
    const opening = this.#openHarness(sessionId, owner);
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
    owner: string | undefined,
  ): Promise<Result<OpenSession, AgentSessionError>> {
    const storage = await this.deps.durableStorage.open(sessionId);
    if (storage.isErr()) return err(storage.error);
    let harness: Harness;
    try {
      harness = await Harness.open(
        storage.value,
        {
          models: await this.deps.modelPools.models(),
          registry: this.#registry,
          identity: { attribution: null },
          // Answer the messages queued behind a failed answer, as after a
          // good one, instead of waiting for the next message.
          settings: { afterFailedRun: "continue", steeringMode: "all" },
          env: (target) => this.#env(sessionId, target),
        },
        context,
      );
    } catch (error) {
      await storage.value.close(context).catch(() => undefined);
      throw error;
    }
    let root: Conversation;
    let unbindActivityOwner: (() => void) | undefined;
    try {
      root = await harness.root(context, {
        agent: {
          model: poolModel(await this.deps.modelPools.defaultPoolId()),
          extensions: [CodingTools],
          cwd: AGENT_WORK_PATH,
        },
        init: async (tx) => {
          const machine = await tx.doc(MachineDoc);
          machine.owner = owner ?? sessionId;
        },
      });
      const machine = await harness.snapshot(MachineDoc, context);
      const activityOwner = owner ?? machine?.owner;
      const providerSessionId = await root.commit(async (tx) => {
        return (await tx.doc(ProviderDoc, root.id)).sessionId;
      }, context);
      unbindActivityOwner = this.deps.modelPools.bindActivityOwner(
        providerSessionId,
        activityOwner === undefined || activityOwner === ""
          ? sessionId
          : activityOwner,
      );
      const agent = await root.agent(context);
      if (!agent.extensions.some(({ name }) => name === CodingTools.name)) {
        await root.configure(
          { extensions: { add: [CodingTools] }, cwd: AGENT_WORK_PATH },
          context,
        );
      }
    } catch (error) {
      unbindActivityOwner?.();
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
      unbindActivityOwner?.();
      if (end.kind === "failed") {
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

  async #env(sessionId: string, target: EnvTarget): Promise<ExecutionEnv> {
    const machine = await target.read.snapshot(MachineDoc, context);
    const owner =
      machine === undefined || machine.owner === "" ? sessionId : machine.owner;
    return this.deps.runner.env(owner, target.cwd ?? AGENT_WORK_PATH);
  }
}

async function runsTools(harness: Harness): Promise<boolean> {
  const inspection = await harness.inspect(context).catch(() => undefined);
  return (
    inspection?.tasks.some(
      ({ record, state }) =>
        record.kind === ToolTask.definition.name && state.kind === "running",
    ) ?? false
  );
}

function validateOptions(options: AgentSessionOptions) {
  if (options.owner !== undefined) assertValidOwner(options.owner);
}

/** The queued inputs, read from the newest `pi.inbox` document. */
async function queuedInputs(
  harness: Harness,
  root: Conversation,
): Promise<QueuedInput[]> {
  const inbox = await harness.snapshot(InboxDoc, root.id, context);
  return inboxInputs(inbox);
}

function inboxInputs(inbox: Readonly<InboxState> | undefined): QueuedInput[] {
  return (inbox?.items ?? []).flatMap((item) =>
    item.mode === "write" ? [] : [toQueuedInput(item)],
  );
}

type InboxInput = Exclude<InboxState["items"][number], { mode: "write" }>;

async function settleLateInputs(root: Conversation): Promise<void> {
  await root.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, root.id);
    if (live.run !== undefined) return;
    const inbox = await tx.doc(InboxDoc, root.id);
    const inputs = inbox.items.filter((item) => item.mode !== "write");
    if (inputs.some((item) => item.entry?.kind !== SUBAGENT_REPORT_KIND)) {
      await root.admit(tx, { type: "continue" });
      return;
    }
    if (inputs.length === 0) return;
    for (const { id } of inputs) {
      tx.settleSubmission(id, { status: "unanswered", reason: "aborted" });
    }
    inbox.items = inbox.items.filter((item) => item.mode === "write");
  }, context);
}

function rootInputs(
  withdrawn: Awaited<ReturnType<Conversation["abort"]>>["withdrawn"],
  root: Conversation,
): QueuedInput[] {
  return withdrawn
    .filter((item) => item.conversationId === root.id)
    .map(toQueuedInput);
}

function toQueuedInput(item: InboxInput): QueuedInput {
  return {
    submissionId: item.id,
    text: contentText(item.content),
    delivery: item.mode,
    ...(item.entry === undefined ? {} : { entry: item.entry }),
  };
}

export function viewUpdate(
  view: ConversationView,
  newest: EntryId | undefined,
): AgentSessionUpdate {
  const reset = newest === undefined;
  const replace = reset || (view.before !== undefined && view.before > newest);
  const entries: EntryRecord[] = replace
    ? [...view.entries]
    : view.entries.filter((entry) => entry.id > newest);
  return {
    reset,
    replace,
    hasEarlier: replace && view.before !== undefined,
    entries,
    live: chatLive(view.docs[LIVE_DOC_KIND]),
    queue: inboxInputs(view.docs[INBOX_DOC_KIND] as InboxState | undefined),
  };
}

function chatLive(live: LiveState | undefined): ChatLive {
  return {
    ...(live?.run === undefined ? {} : { run: live.run }),
    ...(live?.generation === undefined ? {} : { generation: live.generation }),
    ...(live?.runFailure === undefined ? {} : { runFailure: live.runFailure }),
  };
}

async function* conversationUpdates(
  watch: ConversationWatch,
  signal: AbortSignal | undefined,
): AsyncGenerator<AgentSessionUpdate> {
  const pending: { view: ConversationView; delivered: () => void }[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  watch.start(async (call) => {
    if (call.kind !== "value") return;
    await new Promise<void>((delivered) => {
      pending.push({ view: call.value, delivered });
      notify();
    });
  });
  void watch.closed.then(() => {
    ended = true;
    notify();
  });
  const stop = () => {
    void watch.stop();
  };
  signal?.addEventListener("abort", stop, { once: true });
  let newest: EntryId | undefined;
  const send = (view: ConversationView) => {
    const update = viewUpdate(view, newest);
    newest = view.entries.at(-1)?.id ?? newest ?? view.before ?? (0 as EntryId);
    return update;
  };
  try {
    yield send(watch.value);
    for (;;) {
      const next = pending.shift();
      if (next !== undefined) {
        yield send(next.view);
        next.delivered();
        continue;
      }
      if (ended || signal?.aborted === true) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    for (const next of pending.splice(0)) next.delivered();
    await watch.stop();
  }
}

function toDate(millis: string | null): Date | undefined {
  return millis === null ? undefined : new Date(Number(millis));
}
