import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import type { Context } from "@earendil-works/chord/context";
import { apply, type Op } from "@earendil-works/chord/delta";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  type ConversationId,
  type ConversationQuery,
  type CommitResult,
  type ConversationRecord,
  type Cursor,
  type DocumentAddress,
  type DocumentContent,
  type DocumentCopySource,
  type DocumentCreate,
  type DocumentId,
  type DocumentPoint,
  type DocumentQuery,
  type DocumentRecord,
  type EntryId,
  type EntryQuery,
  type EntryRecord,
  type Id,
  type JsonObject,
  type Page,
  ROOT_CONVERSATION_ID,
  type ScanOrder,
  type Seq,
  type Storage,
  type StoredDocument,
  type StorageWrite,
  StorageRequestError,
  type SubmissionId,
  type SubmissionQuery,
  type SubmissionRecord,
  type TaskId,
  type TaskQuery,
  type TaskRecord,
} from "@earendil-works/pi-durable";
import {
  and,
  asc,
  desc,
  DrizzleQueryError,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { Cradle } from "@/server/cradle";
import type { Drizzle, Transaction } from "@/server/database/database";
import {
  durableConversationTable,
  durableDocumentRevisionTable,
  durableDocumentTable,
  durableEntryImageTable,
  durableEntryTable,
  durableEntryTextTable,
  durableImageTable,
  durableRecordIdTable,
  durableSessionTable,
  durableSubmissionTable,
  durableTaskTable,
} from "@/server/database/durable.schema";
import { joinEntry, splitEntry } from "@/server/services/splitEntry";

type Deps = Pick<Cradle, "database" | "logger">;

const INSERT_ROWS = 1000;

export type RetryPolicy = {
  readonly attempts: number;
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
};

export type DurableEntryAppend = (
  tx: Transaction,
  source: { sessionKey: number; sessionId: string; entry: EntryRecord },
) => Promise<void>;

type PostgresDurableStorageOptions = {
  readonly onEntryAppended?: DurableEntryAppend;
  readonly retryPolicy: RetryPolicy;
  readonly onClose?: () => Promise<void>;
};

export type OpenedDurableSession = {
  readonly id: string;
  readonly key: number;
  readonly epoch: number;
  readonly nextId: number;
};

type StoredTask = TaskRecord<JsonValue, JsonValue, JsonValue>;
type StoredEntry = { readonly entry: EntryRecord; readonly commitSeq: Seq };
type RecordType = "conversation" | "entry" | "task" | "submission" | "document";
type ScanStart = { readonly order: ScanOrder; readonly after?: number };
type DocumentAction = {
  create?: DocumentCreate;
  content?: DocumentContent;
  copy?: DocumentCopySource;
  retire: boolean;
};
type SessionColumn = { readonly sessionKey: PgColumn };

class CommitRefusal extends Error {}

const FIRST_MINTED_ID = ROOT_CONVERSATION_ID + 1;
const FIRST_SEQ = 1;
const ID_BLOCK_SIZE = 1000;

export class PostgresDurableStorage implements Storage {
  private closed = false;
  private failure: Error | undefined;
  readonly #failed = Promise.withResolvers<Error>();
  readonly failed = this.#failed.promise;
  private closing: Promise<void> | undefined;
  private admitted = 0;
  private drained: (() => void) | undefined;
  private reservedUntil: number;
  private reserving: Promise<void> | undefined;

  private constructor(
    private readonly deps: Deps,
    private readonly retryPolicy: RetryPolicy,
    private readonly onClose: (() => Promise<void>) | undefined,
    private readonly onEntryAppended: DurableEntryAppend | undefined,
    readonly sessionId: string,
    readonly sessionKey: number,
    private readonly epoch: number,
    private nextId: number,
  ) {
    this.reservedUntil = nextId;
  }

  static open(
    deps: Deps,
    session: OpenedDurableSession,
    options: PostgresDurableStorageOptions,
  ): PostgresDurableStorage {
    return new PostgresDurableStorage(
      deps,
      options.retryPolicy,
      options.onClose,
      options.onEntryAppended,
      session.id,
      session.key,
      session.epoch,
      session.nextId,
    );
  }

  commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    _context: Context,
  ): Promise<CommitResult> {
    return this.admit(async () => {
      const commitIds: string[] = batches.map(() => randomUUID());
      const outcome = await this.retrying(() =>
        this.deps.database.transaction(async (tx) => {
          const session = await this.lockSession(tx, commitIds);
          const replayed =
            session.lastCommit === null
              ? 0
              : commitIds.indexOf(session.lastCommit) + 1;
          const seqs: Seq[] = [];
          for (let index = 0; index < replayed; index++) {
            seqs.push(toSeq(session.nextSeq - replayed + index));
          }
          let nextId = Math.max(this.nextId, session.nextId);
          let refused: { error: unknown } | undefined;
          for (let index = replayed; index < batches.length; index++) {
            const writes = batches[index] ?? [];
            const seq = toSeq(session.nextSeq + seqs.length - replayed);
            try {
              await tx.transaction((batch) =>
                this.applyBatch(batch, writes, seq),
              );
            } catch (error) {
              if (!(error instanceof CommitRefusal)) throw error;
              refused = { error };
              break;
            }
            seqs.push(seq);
            nextId = this.candidateNextId(writes, nextId);
          }
          const last = seqs.length - 1;
          if (last >= replayed) {
            await tx
              .update(durableSessionTable)
              .set({
                nextId,
                nextSeq: session.nextSeq + seqs.length - replayed,
                lastCommit: commitIds[last] ?? null,
              })
              .where(eq(durableSessionTable.key, this.sessionKey));
          }
          return { seqs, nextId, refused };
        }),
      );
      this.nextId = Math.max(this.nextId, outcome.nextId);
      outcome.seqs.forEach((seq, index) => {
        receive(index, seq);
      });
      return outcome.refused === undefined
        ? { kind: "stored", stored: outcome.seqs.length }
        : {
            kind: "refused",
            stored: outcome.seqs.length,
            refused: outcome.refused.error,
          };
    });
  }

  private async applyBatch(
    tx: Transaction,
    writes: readonly StorageWrite[],
    seq: Seq,
  ): Promise<void> {
    const actions = prepareDocumentActions(writes);
    await this.checkGlobalIds(tx, writes);
    await this.checkDocumentActions(tx, actions);
    for (const write of writes) {
      await this.applyTableWrite(tx, write, seq);
    }
    await this.applyDocumentActions(tx, actions, seq);
  }

  mintId<I extends Id<string>>(): Promise<I> {
    return this.admit(async () => {
      while (
        this.nextId >= this.reservedUntil &&
        Number.isSafeInteger(this.nextId)
      ) {
        this.reserving ??= this.reserveIds().finally(() => {
          this.reserving = undefined;
        });
        await this.reserving;
      }
      if (!Number.isSafeInteger(this.nextId)) {
        throw new Error("ID space is exhausted");
      }
      return this.nextId++ as I;
    });
  }

  conversation(
    id: ConversationId,
    _context: Context,
  ): Promise<ConversationRecord | undefined> {
    return this.read(() => this.readConversation(id));
  }

  scanConversations(
    query: ConversationQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<ConversationRecord, Cursor>> {
    return this.read(async () => {
      const start = scanStart(query.order, cursor, "ascending");
      const table = durableConversationTable;
      const rows = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            idAfter(table.id, start),
            query.ownerConversationId === undefined
              ? undefined
              : eq(table.ownerConversationId, query.ownerConversationId),
            query.ownerTaskId === undefined
              ? undefined
              : eq(table.ownerTaskId, query.ownerTaskId),
          ),
        )
        .orderBy(idOrder(table.id, start.order))
        .limit(limit + 1);
      return page(
        rows.map((row) => parseJson(row.record) as ConversationRecord),
        limit,
        start.order,
      );
    });
  }

  entry(id: EntryId, context: Context): Promise<StoredEntry | undefined>;
  entry(
    conversationId: ConversationId,
    id: EntryId,
    context: Context,
  ): Promise<StoredEntry | undefined>;
  entry(
    idOrConversationId: EntryId | ConversationId,
    idOrContext: EntryId | Context,
    maybeContext?: Context,
  ): Promise<StoredEntry | undefined> {
    return this.read(() =>
      maybeContext === undefined
        ? this.readEntry(undefined, idOrConversationId as EntryId)
        : this.readEntry(
            idOrConversationId as ConversationId,
            typeof idOrContext === "number" ? idOrContext : undefined,
          ),
    );
  }

  findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
    _context: Context,
  ): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
    return this.read(() =>
      this.readLatestHeadMarker(conversationId, atOrBeforeEntryId),
    );
  }

  scanEntries(
    query: EntryQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<EntryRecord, Cursor>> {
    return this.read(() => this.readEntries(query, limit, cursor));
  }

  task(id: TaskId, _context: Context): Promise<StoredTask | undefined> {
    return this.read(async () => {
      const table = durableTaskTable;
      const [row] = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(and(this.inSession(table), eq(table.id, id)));
      return row === undefined
        ? undefined
        : (parseJson(row.record) as StoredTask);
    });
  }

  scanTasks(
    query: TaskQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<StoredTask, Cursor>> {
    return this.read(async () => {
      const start = scanStart(query.order, cursor, "ascending");
      const table = durableTaskTable;
      const rows = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            idAfter(table.id, start),
            query.conversationId === undefined
              ? undefined
              : eq(table.conversationId, query.conversationId),
            query.kind === undefined
              ? undefined
              : eq(table.kind, encodeIndexedString(query.kind)),
            query.status === undefined
              ? undefined
              : eq(table.status, query.status),
            query.abortRequested === undefined
              ? undefined
              : eq(table.abortRequested, query.abortRequested),
            query.background === undefined
              ? undefined
              : eq(table.background, query.background),
          ),
        )
        .orderBy(idOrder(table.id, start.order))
        .limit(limit + 1);
      return page(
        rows.map((row) => parseJson(row.record) as StoredTask),
        limit,
        start.order,
      );
    });
  }

  submission(
    id: SubmissionId,
    _context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.read(async () => {
      const table = durableSubmissionTable;
      const [row] = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(and(this.inSession(table), eq(table.id, id)));
      return row === undefined
        ? undefined
        : (parseJson(row.record) as SubmissionRecord);
    });
  }

  scanSubmissions(
    query: SubmissionQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<SubmissionRecord, Cursor>> {
    return this.read(async () => {
      const start = scanStart(query.order, cursor, "ascending");
      const table = durableSubmissionTable;
      const rows = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            idAfter(table.id, start),
            query.conversationId === undefined
              ? undefined
              : eq(table.conversationId, query.conversationId),
            query.status === undefined
              ? undefined
              : eq(table.status, query.status),
          ),
        )
        .orderBy(idOrder(table.id, start.order))
        .limit(limit + 1);
      return page(
        rows.map((row) => parseJson(row.record) as SubmissionRecord),
        limit,
        start.order,
      );
    });
  }

  submissionByRequest(
    conversationId: ConversationId,
    requestId: string,
    _context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.read(async () => {
      const table = durableSubmissionTable;
      const [row] = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            eq(table.conversationId, conversationId),
            eq(table.requestId, encodeIndexedString(requestId)),
          ),
        )
        .limit(1);
      return row === undefined
        ? undefined
        : (parseJson(row.record) as SubmissionRecord);
    });
  }

  findDocument(
    address: DocumentAddress,
    at: DocumentPoint,
    _context: Context,
  ): Promise<DocumentRecord | undefined> {
    return this.read(async () => {
      const table = durableDocumentTable;
      const [row] = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(and(this.addressCondition(address), aliveAt(at)))
        .orderBy(desc(table.createdSeq))
        .limit(1);
      return row === undefined
        ? undefined
        : (parseJson(row.record) as DocumentRecord);
    });
  }

  document(
    id: DocumentId,
    at: DocumentPoint,
    _context: Context,
  ): Promise<StoredDocument | undefined> {
    return this.read(() =>
      this.deps.database.transaction(
        (tx) => this.materializeDocument(tx, id, at),
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
    );
  }

  scanDocuments(
    query: DocumentQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<DocumentRecord, Cursor>> {
    return this.read(async () => {
      const table = durableDocumentTable;
      const scope = scopeColumns(query.scope);
      const rows = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            eq(table.scopeKind, scope.scopeKind),
            eq(table.ownerId, scope.ownerId),
            gt(table.id, cursorId(cursor) ?? -1),
            query.kind === undefined
              ? undefined
              : eq(table.kind, encodeIndexedString(query.kind)),
            aliveAt(query.at),
          ),
        )
        .orderBy(asc(table.id))
        .limit(limit + 1);
      return page(
        rows.map((row) => parseJson(row.record) as DocumentRecord),
        limit,
      );
    });
  }

  close(_context: Context): Promise<void> {
    this.closed = true;
    this.closing ??= this.drain();
    return this.closing;
  }

  fail(error: Error): void {
    if (this.failure !== undefined) return;
    this.failure = error;
    this.#failed.resolve(error);
  }

  private async drain(): Promise<void> {
    if (this.admitted > 0) {
      await new Promise<void>((resolve) => {
        this.drained = resolve;
      });
    }
    await this.onClose?.();
  }

  private async admit<T>(operation: () => Promise<T>): Promise<T> {
    if (this.failure !== undefined) throw this.failure;
    if (this.closed) throw new Error("PostgresDurableStorage is closed");
    this.admitted++;
    try {
      return await operation();
    } finally {
      if (--this.admitted === 0) this.drained?.();
    }
  }

  private read<T>(operation: () => Promise<T>): Promise<T> {
    return this.admit(() => this.retrying(operation));
  }

  private retrying<T>(operation: () => Promise<T>): Promise<T> {
    return retrying(this.deps, this.retryPolicy, operation);
  }

  private inSession(table: SessionColumn): SQL {
    return eq(table.sessionKey, this.sessionKey);
  }

  private async lockSession(tx: Transaction, commitIds: readonly string[]) {
    const [session] = await tx
      .select({
        epoch: durableSessionTable.epoch,
        nextId: durableSessionTable.nextId,
        nextSeq: durableSessionTable.nextSeq,
        lastCommit: durableSessionTable.lastCommit,
      })
      .from(durableSessionTable)
      .where(eq(durableSessionTable.key, this.sessionKey))
      .for("update");
    if (session === undefined) {
      throw new Error(`Durable session ${this.sessionId} is missing`);
    }
    const replaying =
      session.lastCommit !== null && commitIds.includes(session.lastCommit);
    if (!replaying && session.epoch !== this.epoch) {
      throw new Error(
        `Durable session ${this.sessionId} was opened by another storage`,
      );
    }
    return session;
  }

  private async reserveIds(): Promise<void> {
    const from = this.nextId;
    const table = durableSessionTable;
    const [session] = await this.retrying(() =>
      this.deps.database
        .update(table)
        .set({
          nextId: sql`GREATEST(${table.nextId}, ${from}) + ${ID_BLOCK_SIZE}`,
        })
        .where(and(eq(table.key, this.sessionKey), eq(table.epoch, this.epoch)))
        .returning({ nextId: table.nextId }),
    );
    if (session === undefined) {
      throw new Error(
        `Durable session ${this.sessionId} was opened by another storage`,
      );
    }
    this.reservedUntil = session.nextId;
    this.nextId = Math.max(this.nextId, session.nextId - ID_BLOCK_SIZE);
  }

  private async readConversation(
    id: ConversationId,
  ): Promise<ConversationRecord | undefined> {
    const table = durableConversationTable;
    const [row] = await this.deps.database
      .select({ record: table.record })
      .from(table)
      .where(and(this.inSession(table), eq(table.id, id)));
    return row === undefined
      ? undefined
      : (parseJson(row.record) as ConversationRecord);
  }

  private async readKnownConversation(
    id: ConversationId,
  ): Promise<ConversationRecord> {
    const conversation = await this.readConversation(id);
    if (conversation === undefined) {
      throw new StorageRequestError(`Unknown conversation: ${String(id)}`);
    }
    return conversation;
  }

  private async readParent(
    conversation: ConversationRecord,
  ): Promise<ConversationRecord> {
    if (conversation.parent === undefined) {
      throw new Error(`Conversation ${String(conversation.id)} has no parent`);
    }
    const parent = await this.readConversation(
      conversation.parent.conversationId,
    );
    if (parent === undefined) {
      throw new Error(
        `Parent of conversation ${String(conversation.id)} is missing`,
      );
    }
    return parent;
  }

  private async readEntry(
    conversationId: ConversationId | undefined,
    id: EntryId | undefined,
  ): Promise<StoredEntry | undefined> {
    if (id === undefined) {
      throw new StorageRequestError("Storage.entry() requires an entry ID");
    }
    let conversation =
      conversationId === undefined
        ? undefined
        : await this.readKnownConversation(conversationId);
    const table = durableEntryTable;
    const [row] = await this.deps.database
      .select({ record: table.record, commitSeq: table.commitSeq })
      .from(table)
      .where(and(this.inSession(table), eq(table.id, id)));
    if (row === undefined) return undefined;
    const [entry] = await this.joinEntries([row.record]);
    if (entry === undefined) return undefined;
    if (conversation !== undefined) {
      let upperEntryId = Number.POSITIVE_INFINITY;
      while (conversation.id !== entry.conversationId) {
        if (conversation.parent === undefined) return undefined;
        upperEntryId = Math.min(upperEntryId, conversation.parent.at);
        conversation = await this.readParent(conversation);
      }
      if (entry.id > upperEntryId) return undefined;
    }
    return { entry, commitSeq: toSeq(row.commitSeq) };
  }

  private async readLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
  ): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
    let conversation = await this.readKnownConversation(conversationId);
    let upper: number | undefined = atOrBeforeEntryId;
    for (;;) {
      const table = durableEntryTable;
      const [row] = await this.deps.database
        .select({ record: table.record })
        .from(table)
        .where(
          and(
            this.inSession(table),
            eq(table.conversationId, conversation.id),
            isNotNull(table.head),
            upper === undefined ? undefined : lte(table.id, upper),
          ),
        )
        .orderBy(desc(table.id))
        .limit(1);
      if (row !== undefined) {
        const [entry] = await this.joinEntries([row.record]);
        return entry as EntryRecord & { readonly head: EntryId };
      }
      if (conversation.parent === undefined) return undefined;
      upper = Math.min(
        upper ?? Number.POSITIVE_INFINITY,
        conversation.parent.at,
      );
      conversation = await this.readParent(conversation);
    }
  }

  private async readEntries(
    query: EntryQuery,
    limit: number,
    cursor: Cursor | undefined,
  ): Promise<Page<EntryRecord, Cursor>> {
    const { order, after } = scanStart(query.order, cursor, "descending");
    if (order === "ascending") {
      return this.readEntriesAscending(query, limit, after);
    }
    let conversation = await this.readKnownConversation(query.conversationId);
    let upper: number | undefined = query.maxEntryId;
    if (after !== undefined) {
      upper = Math.min(upper ?? Number.MAX_SAFE_INTEGER, after - 1);
    }
    const values: EntryRecord[] = [];
    for (;;) {
      const rows = await this.selectEntries(
        conversation.id,
        query.minEntryId,
        upper,
        "descending",
        limit + 1 - values.length,
      );
      values.push(...rows);
      if (values.length > limit || conversation.parent === undefined) break;
      upper = Math.min(
        upper ?? Number.POSITIVE_INFINITY,
        conversation.parent.at,
      );
      if (query.minEntryId !== undefined && upper < query.minEntryId) break;
      conversation = await this.readParent(conversation);
    }
    return page(values, limit, "descending");
  }

  private async readEntriesAscending(
    query: EntryQuery,
    limit: number,
    after: number | undefined,
  ): Promise<Page<EntryRecord, Cursor>> {
    const segments: { conversationId: ConversationId; upper?: number }[] = [];
    let conversation = await this.readKnownConversation(query.conversationId);
    let upper: number | undefined = query.maxEntryId;
    for (;;) {
      segments.push({
        conversationId: conversation.id,
        ...(upper === undefined ? {} : { upper }),
      });
      if (conversation.parent === undefined) break;
      upper = Math.min(
        upper ?? Number.POSITIVE_INFINITY,
        conversation.parent.at,
      );
      if (query.minEntryId !== undefined && upper < query.minEntryId) break;
      conversation = await this.readParent(conversation);
    }
    let lower: number | undefined = query.minEntryId;
    if (after !== undefined) lower = Math.max(lower ?? after + 1, after + 1);
    const values: EntryRecord[] = [];
    for (const segment of segments.reverse()) {
      const rows = await this.selectEntries(
        segment.conversationId,
        lower,
        segment.upper,
        "ascending",
        limit + 1 - values.length,
      );
      values.push(...rows);
      if (values.length > limit) break;
    }
    return page(values, limit, "ascending");
  }

  private async selectEntries(
    conversationId: ConversationId,
    lower: number | undefined,
    upper: number | undefined,
    order: ScanOrder,
    limit: number,
  ): Promise<EntryRecord[]> {
    const table = durableEntryTable;
    const rows = await this.deps.database
      .select({ record: table.record })
      .from(table)
      .where(
        and(
          this.inSession(table),
          eq(table.conversationId, conversationId),
          lower === undefined ? undefined : gte(table.id, lower),
          upper === undefined ? undefined : lte(table.id, upper),
        ),
      )
      .orderBy(idOrder(table.id, order))
      .limit(limit);
    return this.joinEntries(rows.map((row) => row.record));
  }

  private async joinEntries(
    records: readonly string[],
  ): Promise<EntryRecord[]> {
    const entries = records.map((record) => parseJson(record) as EntryRecord);
    const conversationId = entries[0]?.conversationId;
    if (conversationId === undefined) return [];
    const ids = entries.map((entry) => entry.id);
    const texts = durableEntryTextTable;
    const places = durableEntryImageTable;
    const images = durableImageTable;
    const [textRows, imageRows] = await Promise.all([
      this.deps.database
        .select({ entryId: texts.entryId, path: texts.path, text: texts.text })
        .from(texts)
        .where(
          and(
            this.inSession(texts),
            eq(texts.conversationId, conversationId),
            sql`${texts.entryId} = ANY(${sql.param(ids)}::bigint[])`,
            isNotNull(texts.path),
          ),
        ),
      this.deps.database
        .select({
          entryId: places.entryId,
          path: places.path,
          bytes: images.bytes,
        })
        .from(places)
        .innerJoin(
          images,
          and(
            eq(images.sessionKey, places.sessionKey),
            eq(images.hash, places.hash),
          ),
        )
        .where(
          and(
            this.inSession(places),
            sql`${places.entryId} = ANY(${sql.param(ids)}::bigint[])`,
          ),
        ),
    ]);
    const textsOf = Map.groupBy(textRows, (row) => row.entryId);
    const imagesOf = Map.groupBy(imageRows, (row) => row.entryId);
    return entries.map((entry) =>
      joinEntry(
        entry,
        textsOf.get(entry.id) ?? [],
        imagesOf.get(entry.id) ?? [],
      ),
    );
  }

  private async insertEntry(
    tx: Transaction,
    entry: EntryRecord,
    seq: Seq,
  ): Promise<void> {
    const sessionKey = this.sessionKey;
    const { kind, at, record, texts, images } = splitEntry(entry);
    await tx.insert(durableEntryTable).values({
      sessionKey,
      id: entry.id,
      conversationId: entry.conversationId,
      head: entry.head ?? null,
      commitSeq: seq,
      kind,
      at,
      record: encodeJson(record),
    });
    for (const rows of chunks(texts)) {
      await tx.insert(durableEntryTextTable).values(
        rows.map((text) => ({
          ...text,
          sessionKey,
          conversationId: entry.conversationId,
          entryId: entry.id,
        })),
      );
    }
    for (const rows of chunks(images)) {
      await tx
        .insert(durableImageTable)
        .values(rows.map(({ hash, bytes }) => ({ sessionKey, hash, bytes })))
        .onConflictDoNothing();
      await tx.insert(durableEntryImageTable).values(
        rows.map(({ path, hash }) => ({
          sessionKey,
          entryId: entry.id,
          path,
          hash,
        })),
      );
    }
  }

  private async materializeDocument(
    tx: Transaction,
    id: DocumentId,
    at: DocumentPoint,
  ): Promise<StoredDocument | undefined> {
    const record = await this.readDocumentRecord(tx, id);
    if (record === undefined) return undefined;
    if (at !== "current" && isCurrentOnly(record)) {
      throw new StorageRequestError(
        `Document ${String(id)} does not retain historical content`,
      );
    }
    if (!isAliveAt(record, at)) return undefined;
    const table = durableDocumentRevisionTable;
    const upper = at === "current" ? Number.MAX_SAFE_INTEGER : at;
    const [base] = await tx
      .select()
      .from(table)
      .where(
        and(
          this.inSession(table),
          eq(table.documentId, id),
          eq(table.kind, "base"),
          lte(table.seq, upper),
        ),
      )
      .orderBy(desc(table.seq))
      .limit(1);
    if (base === undefined) {
      throw new Error(`Document ${String(id)} is missing a required base`);
    }
    let value = parseJson(base.content) as JsonObject;
    const tail = await tx
      .select()
      .from(table)
      .where(
        and(
          this.inSession(table),
          eq(table.documentId, id),
          gt(table.seq, base.seq),
          lte(table.seq, upper),
        ),
      )
      .orderBy(asc(table.seq));
    for (const revision of tail) {
      if (revision.kind !== "delta" || revision.version !== base.version) {
        throw new Error(
          `Document ${String(id)} crosses a stored version boundary without a base`,
        );
      }
      value = apply(value, parseJson(revision.content) as Op[]);
    }
    return {
      record,
      version: base.version,
      value,
      deltasSinceBase: tail.length,
    };
  }

  private async readDocumentRecord(
    executor: Transaction,
    id: DocumentId,
  ): Promise<DocumentRecord | undefined> {
    const table = durableDocumentTable;
    const [row] = await executor
      .select({ record: table.record })
      .from(table)
      .where(and(this.inSession(table), eq(table.id, id)));
    return row === undefined
      ? undefined
      : (parseJson(row.record) as DocumentRecord);
  }

  private candidateNextId(
    writes: readonly StorageWrite[],
    from: number,
  ): number {
    let nextId = from;
    for (const write of writes) {
      const id = writeId(write);
      if (id !== undefined) nextId = Math.max(nextId, id + 1);
    }
    return nextId;
  }

  private async checkGlobalIds(
    tx: Transaction,
    writes: readonly StorageWrite[],
  ): Promise<void> {
    const claimed = new Map<number, RecordType>();
    for (const write of writes) {
      const id = writeId(write);
      if (id === undefined) continue;
      const recordType: RecordType = write.type.startsWith("document.")
        ? "document"
        : (write.type as RecordType);
      const table = durableRecordIdTable;
      const [row] = await tx
        .select({ recordType: table.recordType })
        .from(table)
        .where(and(this.inSession(table), eq(table.id, id)));
      const existing = row?.recordType;
      const earlier = claimed.get(id);
      if (
        recordType === "conversation" ||
        recordType === "entry" ||
        recordType === "document"
      ) {
        if (existing !== undefined) {
          throw new CommitRefusal(
            `ID ${String(id)} already belongs to ${existing}`,
          );
        }
        if (earlier !== undefined) {
          throw new CommitRefusal(`ID ${String(id)} is written more than once`);
        }
      } else {
        if (existing !== undefined && existing !== recordType) {
          throw new CommitRefusal(
            `ID ${String(id)} already belongs to ${existing}`,
          );
        }
        if (earlier !== undefined && earlier !== recordType) {
          throw new CommitRefusal(
            `ID ${String(id)} is written as two record types`,
          );
        }
      }
      claimed.set(id, recordType);
    }
  }

  private async checkDocumentActions(
    tx: Transaction,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
  ): Promise<void> {
    const liveCounts = new Map<string, number>();
    for (const [id, action] of actions) {
      if (action.copy !== undefined && actions.has(action.copy.id)) {
        throw new CommitRefusal(
          `Document copy ${String(id)} source is changed in the copy batch`,
        );
      }
      const existing = await this.readDocumentRecord(tx, id);
      if (action.create === undefined && existing === undefined) {
        throw new CommitRefusal(`Unknown document: ${String(id)}`);
      }
      if (action.create !== undefined && existing !== undefined) {
        throw new CommitRefusal(`Document ${String(id)} already exists`);
      }
      if (existing?.retiredAt !== undefined) {
        throw new CommitRefusal(`Document ${String(id)} is retired`);
      }
      if (action.content?.kind === "delta") {
        const table = durableDocumentRevisionTable;
        const [previous] = await tx
          .select({ version: table.version })
          .from(table)
          .where(and(this.inSession(table), eq(table.documentId, id)))
          .orderBy(desc(table.seq))
          .limit(1);
        if (previous === undefined) {
          throw new CommitRefusal(`Document ${String(id)} delta has no base`);
        }
        if (previous.version !== action.content.version) {
          throw new CommitRefusal(
            `Document ${String(id)} version transition requires a base`,
          );
        }
      }
      const address = action.create ?? existing;
      if (address === undefined) continue;
      const key = addressKey(address);
      let live = liveCounts.get(key);
      if (live === undefined) {
        live = (await this.hasCurrentDocument(tx, address)) ? 1 : 0;
      }
      if (action.retire && existing !== undefined) live--;
      if (action.create !== undefined && !action.retire) live++;
      liveCounts.set(key, live);
    }
    for (const live of liveCounts.values()) {
      if (live > 1) {
        throw new CommitRefusal(
          "Document address already has a current incarnation",
        );
      }
    }
  }

  private async hasCurrentDocument(
    tx: Transaction,
    address: DocumentAddress,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: durableDocumentTable.id })
      .from(durableDocumentTable)
      .where(and(this.addressCondition(address), aliveAt("current")))
      .limit(1);
    return row !== undefined;
  }

  private addressCondition(address: DocumentAddress): SQL | undefined {
    const parts = addressParts(address);
    const table = durableDocumentTable;
    return and(
      this.inSession(table),
      eq(table.kind, parts.kind),
      eq(table.scopeKind, parts.scopeKind),
      eq(table.ownerId, parts.ownerId),
      eq(table.family, parts.family),
      eq(table.keyValue, parts.keyValue),
    );
  }

  private async applyTableWrite(
    tx: Transaction,
    write: StorageWrite,
    seq: Seq,
  ): Promise<void> {
    const sessionKey = this.sessionKey;
    switch (write.type) {
      case "conversation": {
        await this.claimId(tx, write.value.id, "conversation");
        await tx.insert(durableConversationTable).values({
          sessionKey,
          id: write.value.id,
          ownerConversationId: write.value.owner?.conversationId ?? null,
          ownerTaskId: write.value.owner?.taskId ?? null,
          record: encodeJson(write.value),
        });
        break;
      }
      case "entry": {
        await this.claimId(tx, write.value.id, "entry");
        await this.insertEntry(tx, write.value, seq);
        await this.onEntryAppended?.(tx, {
          sessionKey,
          sessionId: this.sessionId,
          entry: write.value,
        });
        break;
      }
      case "task": {
        await this.claimId(tx, write.value.id, "task");
        const table = durableTaskTable;
        const columns = {
          conversationId: write.value.conversationId,
          kind: encodeIndexedString(write.value.kind),
          status: write.value.state.status,
          abortRequested: write.value.abortRequested,
          background: write.value.background,
          record: encodeJson(write.value),
        };
        await tx
          .insert(table)
          .values({ sessionKey, id: write.value.id, ...columns })
          .onConflictDoUpdate({
            target: [table.sessionKey, table.id],
            set: columns,
          });
        break;
      }
      case "submission": {
        await this.claimId(tx, write.value.id, "submission");
        const table = durableSubmissionTable;
        const columns = {
          conversationId: write.value.conversationId,
          requestId:
            write.value.requestId === undefined
              ? null
              : encodeIndexedString(write.value.requestId),
          status: write.value.status,
          record: encodeJson(write.value),
        };
        await tx
          .insert(table)
          .values({ sessionKey, id: write.value.id, ...columns })
          .onConflictDoUpdate({
            target: [table.sessionKey, table.id],
            set: columns,
          });
        break;
      }
      case "document.create":
      case "document.copy":
      case "document.change":
      case "document.retire":
        break;
    }
  }

  private async claimId(
    tx: Transaction,
    id: number,
    recordType: RecordType,
  ): Promise<void> {
    await tx
      .insert(durableRecordIdTable)
      .values({ sessionKey: this.sessionKey, id, recordType })
      .onConflictDoNothing();
  }

  private async applyDocumentActions(
    tx: Transaction,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
    seq: Seq,
  ): Promise<void> {
    const revisions = durableDocumentRevisionTable;
    const documents = durableDocumentTable;
    for (const [id, action] of actions) {
      let content = action.content;
      if (action.copy !== undefined && action.create !== undefined) {
        content = await this.copiedContent(tx, id, action.copy, action.create);
      }
      let record: DocumentRecord;
      if (action.create === undefined) {
        const existing = await this.readDocumentRecord(tx, id);
        if (existing === undefined) {
          throw new CommitRefusal(`Unknown document: ${String(id)}`);
        }
        record = existing;
      } else {
        record = {
          ...action.create,
          createdAt: seq,
          ...(action.retire ? { retiredAt: seq } : {}),
        };
        const parts = addressParts(record);
        await this.claimId(tx, id, "document");
        await tx.insert(documents).values({
          sessionKey: this.sessionKey,
          id,
          kind: parts.kind,
          family: parts.family,
          keyValue: parts.keyValue,
          scopeKind: parts.scopeKind,
          ownerId: parts.ownerId,
          createdSeq: seq,
          retiredSeq: action.retire ? seq : null,
          record: encodeJson(record),
        });
      }
      if (content !== undefined) {
        if (content.kind === "base" && isCurrentOnly(record)) {
          await tx
            .delete(revisions)
            .where(
              and(this.inSession(revisions), eq(revisions.documentId, id)),
            );
        }
        await tx.insert(revisions).values({
          sessionKey: this.sessionKey,
          documentId: id,
          seq,
          kind: content.kind,
          version: content.version,
          content:
            content.kind === "base"
              ? encodeJson(content.value)
              : encodeJson(content.ops),
        });
      }
      if (action.retire) {
        if (action.create === undefined) {
          record = { ...record, retiredAt: seq };
          await tx
            .update(documents)
            .set({ retiredSeq: seq, record: encodeJson(record) })
            .where(and(this.inSession(documents), eq(documents.id, id)));
        }
        if (isCurrentOnly(record)) {
          await tx
            .delete(revisions)
            .where(
              and(this.inSession(revisions), eq(revisions.documentId, id)),
            );
        }
      }
    }
  }

  private async copiedContent(
    tx: Transaction,
    id: DocumentId,
    source: DocumentCopySource,
    create: DocumentCreate,
  ): Promise<DocumentContent> {
    try {
      const stored = await this.materializeDocument(tx, source.id, source.at);
      if (stored === undefined) {
        throw new Error(
          `Fork source document ${String(source.id)} cannot be read`,
        );
      }
      if (
        stored.record.scope.kind !== "conversation" ||
        create.scope.kind !== "conversation" ||
        stored.record.kind !== create.kind ||
        stored.record.key !== create.key ||
        stored.record.history !== create.history ||
        stored.record.fork !== create.fork
      ) {
        throw new Error(
          `Fork source document ${String(source.id)} does not match the copied record`,
        );
      }
      return { kind: "base", version: stored.version, value: stored.value };
    } catch (error) {
      if (error instanceof DrizzleQueryError) throw error;
      throw new CommitRefusal(`Document copy ${String(id)} was rejected`, {
        cause: error,
      });
    }
  }
}

const TRANSIENT_SQLSTATES = new Set([
  "40001",
  "40P01",
  "53300",
  "57P01",
  "57P02",
  "57P03",
]);
const TRANSIENT_NETWORK_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ETIMEDOUT",
]);
const TRANSIENT_MESSAGES = [
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
  "Client has encountered a connection error and is not queryable",
];

function isTransientDatabaseError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    const code: unknown = "code" in current ? current.code : undefined;
    if (
      typeof code === "string" &&
      (code.startsWith("08") ||
        TRANSIENT_SQLSTATES.has(code) ||
        TRANSIENT_NETWORK_CODES.has(code))
    ) {
      return true;
    }
    const message = current.message;
    if (TRANSIENT_MESSAGES.some((transient) => message.includes(transient))) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

export async function retrying<T>(
  deps: Pick<Cradle, "logger">,
  policy: RetryPolicy,
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (caught) {
      const error = withoutQueryParams(caught);
      if (attempt >= policy.attempts || !isTransientDatabaseError(error)) {
        throw error;
      }
      const delayMs = Math.min(
        policy.maxDelayMs,
        policy.initialDelayMs * 2 ** (attempt - 1),
      );
      deps.logger.warn(
        { err: error, attempt, delayMs },
        "Retrying a durable storage operation after a transient database error",
      );
      await sleep(delayMs);
    }
  }
}

function withoutQueryParams(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error;
  return new Error(`Failed query: ${error.query}`, {
    cause: withoutQueryParams(error.cause),
  });
}

export async function createDurableSession(
  database: Drizzle,
  sessionId: string,
): Promise<number> {
  const table = durableSessionTable;
  await database
    .insert(table)
    .values({
      id: sessionId,
      epoch: 0,
      nextId: FIRST_MINTED_ID,
      nextSeq: FIRST_SEQ,
      lastCommit: null,
    })
    .onConflictDoNothing({ target: table.id });
  const [session] = await database
    .select({ key: table.key })
    .from(table)
    .where(eq(table.id, sessionId));
  if (session === undefined) {
    throw new Error(`Durable session ${sessionId} is missing`);
  }
  return session.key;
}

export async function claimDurableSession(
  database: NodePgDatabase,
  session: { id: string; key: number },
): Promise<OpenedDurableSession> {
  const table = durableSessionTable;
  const [claimed] = await database
    .update(table)
    .set({ epoch: sql`${table.epoch} + 1` })
    .where(eq(table.key, session.key))
    .returning({ epoch: table.epoch, nextId: table.nextId });
  if (claimed === undefined) {
    throw new Error(`Durable session ${session.id} is missing`);
  }
  return { ...session, ...claimed };
}

const toSeq = (value: number) => value as Seq;

const parseJson = (text: string): unknown => JSON.parse(text);
const encodeJson = (value: unknown) => JSON.stringify(value);
const encodeIndexedString = (value: string) => JSON.stringify(value);

function scanStart(
  requested: ScanOrder | undefined,
  cursor: Cursor | undefined,
  fallback: ScanOrder,
): ScanStart {
  if (
    requested !== undefined &&
    requested !== "ascending" &&
    requested !== "descending"
  ) {
    throw new StorageRequestError(`Invalid scan order: ${String(requested)}`);
  }
  if (cursor === undefined) return { order: requested ?? fallback };
  const after = cursorId(cursor);
  const stored = cursor["order"];
  if (
    after === undefined ||
    (stored !== undefined && stored !== "ascending" && stored !== "descending")
  ) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  const order = stored ?? fallback;
  if (requested !== undefined && requested !== order) {
    throw new StorageRequestError(
      `The cursor continues a ${order} scan; the query asks for ${requested}`,
    );
  }
  return { order, after };
}

function cursorId(cursor: Cursor | undefined): number | undefined {
  if (cursor === undefined) return undefined;
  const after = cursor["after"];
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  return after;
}

function page<T extends { readonly id: number }>(
  values: readonly T[],
  limit: number,
  order: ScanOrder = "ascending",
): Page<T, Cursor> {
  const items = values.slice(0, limit);
  const last = items.at(-1);
  if (values.length <= limit || last === undefined) return { items };
  return { items, next: { after: last.id, order } };
}

function idAfter(column: PgColumn, start: ScanStart): SQL | undefined {
  if (start.after === undefined) return undefined;
  return start.order === "ascending"
    ? gt(column, start.after)
    : lt(column, start.after);
}

function idOrder(column: PgColumn, order: ScanOrder): SQL {
  return order === "ascending" ? asc(column) : desc(column);
}

function scopeColumns(scope: DocumentRecord["scope"]) {
  switch (scope.kind) {
    case "session":
      return { scopeKind: "session", ownerId: 0 };
    case "conversation":
      return { scopeKind: "conversation", ownerId: scope.conversationId };
    case "task":
      return { scopeKind: "task", ownerId: scope.taskId };
  }
}

function addressParts(address: DocumentAddress) {
  return {
    kind: encodeIndexedString(address.kind),
    ...scopeColumns(address.scope),
    family: address.key !== undefined,
    keyValue: encodeIndexedString(address.key ?? ""),
  };
}

function addressKey(address: DocumentAddress): string {
  const parts = addressParts(address);
  return JSON.stringify([
    parts.kind,
    parts.scopeKind,
    parts.ownerId,
    parts.family,
    parts.keyValue,
  ]);
}

function aliveAt(at: DocumentPoint): SQL | undefined {
  const table = durableDocumentTable;
  if (at === "current") return isNull(table.retiredSeq);
  return and(
    lte(table.createdSeq, at),
    or(isNull(table.retiredSeq), gt(table.retiredSeq, at)),
  );
}

function isAliveAt(record: DocumentRecord, at: DocumentPoint): boolean {
  if (at === "current") return record.retiredAt === undefined;
  return (
    record.createdAt <= at &&
    (record.retiredAt === undefined || at < record.retiredAt)
  );
}

function isCurrentOnly(record: DocumentRecord): boolean {
  return record.scope.kind !== "conversation" || record.history === "latest";
}

function writeId(write: StorageWrite): number | undefined {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return write.value.id;
    case "document.create":
    case "document.copy":
      return write.record.id;
    case "document.change":
    case "document.retire":
      return undefined;
  }
}

function prepareDocumentActions(
  writes: readonly StorageWrite[],
): Map<DocumentId, DocumentAction> {
  const actions = new Map<DocumentId, DocumentAction>();
  for (const write of writes) {
    if (
      write.type !== "document.create" &&
      write.type !== "document.copy" &&
      write.type !== "document.change" &&
      write.type !== "document.retire"
    ) {
      continue;
    }
    const id = "record" in write ? write.record.id : write.id;
    let action = actions.get(id);
    if (action === undefined) {
      action = { retire: false };
      actions.set(id, action);
    }
    switch (write.type) {
      case "document.create":
      case "document.copy":
        if (
          action.create !== undefined ||
          action.content !== undefined ||
          action.copy !== undefined
        ) {
          throw new CommitRefusal(
            `Document ${String(id)} has more than one content command`,
          );
        }
        action.create = write.record;
        if (write.type === "document.create") action.content = write.content;
        else action.copy = write.source;
        break;
      case "document.change":
        if (action.content !== undefined || action.copy !== undefined) {
          throw new CommitRefusal(
            `Document ${String(id)} has more than one content command`,
          );
        }
        action.content = write.content;
        break;
      case "document.retire":
        if (action.retire) {
          throw new CommitRefusal(
            `Document ${String(id)} is retired more than once`,
          );
        }
        action.retire = true;
        break;
    }
  }
  return actions;
}

function* chunks<T>(rows: readonly T[]): Generator<readonly T[]> {
  for (let start = 0; start < rows.length; start += INSERT_ROWS) {
    yield rows.slice(start, start + INSERT_ROWS);
  }
}
