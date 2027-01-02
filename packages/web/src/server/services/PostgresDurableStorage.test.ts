import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type DocumentId,
  type EntryId,
  type EntryRecord,
  ROOT_CONVERSATION_ID,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import {
  commitWrites,
  registerStorageConformance,
} from "@earendil-works/pi-durable/testing";
import { and, DrizzleQueryError, eq, ilike, sql } from "drizzle-orm";
import { pino } from "pino";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import type { Drizzle } from "@/server/database/database";
import {
  durableEntryTextTable,
  durableImageTable,
} from "@/server/database/durable.schema";
import {
  claimDurableSession,
  createDurableSession,
  PostgresDurableStorage,
  type RetryPolicy,
} from "@/server/services/PostgresDurableStorage";
import { useTestDependencies } from "@/server/testUtils";

const context = BACKGROUND_CONTEXT;
const FAST_RETRY: RetryPolicy = {
  attempts: 5,
  initialDelayMs: 10,
  maxDelayMs: 50,
};

describe("PostgresDurableStorage", () => {
  const { getContainer, openDatabase } = useTestDependencies();

  function openStorage(
    sessionId: string,
    database = getContainer().cradle.database,
  ) {
    const { logger } = getContainer().cradle;
    return openSession({ logger, database }, sessionId);
  }

  registerStorageConformance(
    { describe, expect, it },
    "conformance",
    async (use) => {
      const storage = await openStorage(randomUUID());
      try {
        await use(storage);
      } finally {
        await storage.close(context);
      }
    },
  );

  it("keeps sessions apart when they use the same record IDs", async () => {
    const first = await openStorage(randomUUID());
    const second = await openStorage(randomUUID());
    const firstEntry = await commitRootEntry(first, "first");
    const secondEntry = await commitRootEntry(second, "second");

    expect(secondEntry.id).toBe(firstEntry.id);
    expect(await entryTexts(first)).toEqual(["first"]);
    expect(await entryTexts(second)).toEqual(["second"]);

    await first.close(context);
    await second.close(context);
  });

  it("refuses commits once another storage opened the session", async () => {
    const sessionId = randomUUID();
    const first = await openStorage(sessionId);
    await commitRootEntry(first, "one");

    const second = await openStorage(sessionId);

    await expect(commitWrites(first, [], context)).rejects.toThrow(
      "was opened by another storage",
    );
    await commitEntry(second, "two");
    expect(await entryTexts(second)).toEqual(["one", "two"]);
    await first.close(context);
    await second.close(context);
  });

  it("keeps documents, submissions and head markers apart between sessions", async () => {
    const first = await openStorage(randomUUID());
    const second = await openStorage(randomUUID());
    const sessions = [first, second];
    for (const [index, storage] of sessions.entries()) {
      await commitRootEntry(storage, `entry ${String(index)}`);
      const documentId = await storage.mintId<DocumentId>();
      const headId = await storage.mintId<EntryId>();
      await commitWrites(
        storage,
        [
          {
            type: "document.create",
            record: {
              id: documentId,
              kind: "test.settings",
              scope: { kind: "session" },
            },
            content: { kind: "base", version: 1, value: { owner: index } },
          },
          {
            type: "entry",
            value: {
              id: headId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "test.head",
              head: headId,
              data: index,
            },
          },
        ],
        context,
      );
    }
    const settings = {
      kind: "test.settings",
      scope: { kind: "session" },
    } as const;
    const firstDocument = await first.findDocument(
      settings,
      "current",
      context,
    );
    if (firstDocument === undefined) throw new Error("No document");
    await commitWrites(
      first,
      [
        {
          type: "document.change",
          id: firstDocument.id,
          content: { kind: "base", version: 1, value: { owner: 10 } },
        },
      ],
      context,
    );
    await commitWrites(
      first,
      [{ type: "document.retire", id: firstDocument.id }],
      context,
    );

    expect(
      await first.findDocument(settings, "current", context),
    ).toBeUndefined();
    const secondDocument = await second.findDocument(
      settings,
      "current",
      context,
    );
    if (secondDocument === undefined) throw new Error("No document");
    expect(
      (await second.document(secondDocument.id, "current", context))?.value,
    ).toEqual({ owner: 1 });
    for (const [index, storage] of sessions.entries()) {
      expect(
        (
          await storage.findLatestHeadMarker(
            ROOT_CONVERSATION_ID,
            undefined,
            context,
          )
        )?.data,
      ).toBe(index);
    }
    const submissionId = await first.mintId<SubmissionId>();
    await commitWrites(
      first,
      [
        {
          type: "submission",
          value: {
            id: submissionId,
            conversationId: ROOT_CONVERSATION_ID,
            type: "input",
            status: "queued",
            requestId: "request-1",
          },
        },
      ],
      context,
    );
    expect(
      (
        await first.submissionByRequest(
          ROOT_CONVERSATION_ID,
          "request-1",
          context,
        )
      )?.id,
    ).toBe(submissionId);
    expect(
      await second.submissionByRequest(
        ROOT_CONVERSATION_ID,
        "request-1",
        context,
      ),
    ).toBeUndefined();
    expect(await second.submission(submissionId, context)).toBeUndefined();
    await first.close(context);
    await second.close(context);
  });

  it("rebuilds split entries exactly and finds their text", async () => {
    const storage = await openStorage(randomUUID());
    await commitRootEntry(storage, "root");
    const image = Buffer.from([0, 1, 2, 250, 251, 252]).toString("base64");
    const at = Date.UTC(2026, 0, 2, 3, 4, 5, 678);
    const texts = [
      "plain 50% of _it_",
      "nul \0 inside",
      "lone \ud800 half",
      "",
    ];
    const entry: EntryRecord = {
      id: await storage.mintId<EntryId>(),
      conversationId: ROOT_CONVERSATION_ID,
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId: "call",
          toolName: "bash",
          content: [
            ...texts.map((text) => ({ type: "text" as const, text })),
            { type: "image", data: image, mimeType: "image/png" },
            { type: "image", data: image, mimeType: "image/png" },
            { type: "image", data: "not base64!", mimeType: "image/png" },
          ],
          isError: false,
          timestamp: at,
        },
        { role: "user", content: "a string", timestamp: at + 1000 },
      ],
      data: { diagnostics: [] },
    };
    await commitWrites(storage, [{ type: "entry", value: entry }], context);

    const read = (await storage.entry(entry.id, context))?.entry;
    expect(JSON.stringify(read)).toBe(JSON.stringify(entry));

    const { database } = getContainer().cradle;
    const found = await database
      .select({
        type: durableEntryTextTable.type,
        tool: durableEntryTextTable.tool,
        at: durableEntryTextTable.at,
        text: durableEntryTextTable.text,
      })
      .from(durableEntryTextTable)
      .where(
        and(
          eq(durableEntryTextTable.sessionKey, storage.sessionKey),
          ilike(durableEntryTextTable.text, "%NUL  inside%"),
        ),
      );
    expect(found).toEqual([
      {
        type: "tool_output",
        tool: "bash",
        at: new Date(at),
        text: "nul  inside",
      },
    ]);
    const [later] = await database
      .select({ at: durableEntryTextTable.at })
      .from(durableEntryTextTable)
      .where(
        and(
          eq(durableEntryTextTable.sessionKey, storage.sessionKey),
          eq(durableEntryTextTable.text, "a string"),
        ),
      );
    expect(later?.at).toEqual(new Date(at + 1000));
    const images = await database
      .select({ hash: durableImageTable.hash })
      .from(durableImageTable)
      .where(eq(durableImageTable.sessionKey, storage.sessionKey));
    expect(images).toHaveLength(1);
    await storage.close(context);
  });

  it("rebuilds split entries through a fork's head marker and scans", async () => {
    const sessions = [
      await openStorage(randomUUID()),
      await openStorage(randomUUID()),
    ];
    const written: {
      storage: PostgresDurableStorage;
      entry: EntryRecord;
      forkId: ConversationId;
    }[] = [];
    for (const [index, storage] of sessions.entries()) {
      await commitRootEntry(storage, "root");
      const id = await storage.mintId<EntryId>();
      const forkId = await storage.mintId<ConversationId>();
      const data = Buffer.from(`image ${String(index)}`).toString("base64");
      const entry: EntryRecord = {
        id,
        conversationId: ROOT_CONVERSATION_ID,
        kind: "test.head",
        model: [
          {
            role: "user",
            content: [
              { type: "text", text: `text ${String(index)}` },
              { type: "image", data, mimeType: "image/png" },
            ],
            timestamp: 1,
          },
        ],
        head: id,
      };
      await commitWrites(storage, [{ type: "entry", value: entry }], context);
      await commitWrites(
        storage,
        [
          {
            type: "conversation",
            value: {
              id: forkId,
              parent: { conversationId: ROOT_CONVERSATION_ID, at: id },
            },
          },
        ],
        context,
      );
      written.push({ storage, entry, forkId });
    }

    expect(written[0]?.entry.id).toBe(written[1]?.entry.id);
    for (const { storage, entry, forkId } of written) {
      expect(
        await storage.findLatestHeadMarker(forkId, undefined, context),
      ).toEqual(entry);
      expect((await storage.entry(entry.id, context))?.entry).toEqual(entry);
      for (const order of ["ascending", "descending"] as const) {
        const page = await storage.scanEntries(
          { conversationId: forkId, order },
          10,
          undefined,
          context,
        );
        expect(page.items).toContainEqual(entry);
      }
      await storage.close(context);
    }
  });

  it("stores an entry with more text blocks than one statement can hold", async () => {
    const storage = await openStorage(randomUUID());
    await commitRootEntry(storage, "root");
    const entry: EntryRecord = {
      id: await storage.mintId<EntryId>(),
      conversationId: ROOT_CONVERSATION_ID,
      kind: "pi.user",
      model: [
        {
          role: "user",
          content: Array.from({ length: 8000 }, (_, index) => ({
            type: "text" as const,
            text: String(index),
          })),
          timestamp: 1,
        },
      ],
    };
    await commitWrites(storage, [{ type: "entry", value: entry }], context);

    expect((await storage.entry(entry.id, context))?.entry).toEqual(entry);
    await storage.close(context);
  });

  it("reports the first failure and refuses later calls", async () => {
    const storage = await openStorage(randomUUID());
    const first = new Error("first");

    storage.fail(first);
    storage.fail(new Error("second"));

    expect(await storage.failed).toBe(first);
    await expect(commitWrites(storage, [], context)).rejects.toBe(first);
  });

  it("has every committed entry after a reopen on a new connection", async () => {
    const sessionId = randomUUID();
    const first = await openStorage(sessionId);
    await commitRootEntry(first, "one");
    const second = await commitEntry(first, "two");
    const minted = await first.mintId();
    await first.close(context);

    const database = openDatabase();
    try {
      const reopened = await openStorage(sessionId, database);
      expect(await entryTexts(reopened)).toEqual(["one", "two"]);
      expect(
        (await reopened.entry(ROOT_CONVERSATION_ID, second.id, context))?.entry,
      ).toEqual(second);
      expect(await reopened.mintId()).toBeGreaterThan(minted);
      await reopened.close(context);
    } finally {
      await database.$client.end();
    }
  });
});

describe("PostgresDurableStorage retries", () => {
  const { getContainer } = useTestDependencies();

  function openStorage(database: Drizzle = getContainer().cradle.database) {
    const { logger } = getContainer().cradle;
    return openSession({ logger, database }, randomUUID());
  }

  it("retries a read whose connection Postgres terminates", async () => {
    const storage = await openStorage();
    await commitRootEntry(storage, "one");

    const texts = await whileTerminatingBlockedQuery(
      getContainer().cradle.database,
      "durable_entry",
      () => entryTexts(storage),
    );

    expect(texts).toEqual(["one"]);
    await storage.close(context);
  });

  it("retries a commit whose connection Postgres terminates", async () => {
    const storage = await openStorage();
    await commitRootEntry(storage, "one");

    await whileTerminatingBlockedQuery(
      getContainer().cradle.database,
      "durable_session",
      () => commitEntry(storage, "two"),
    );

    expect(await entryTexts(storage)).toEqual(["one", "two"]);
    await storage.close(context);
  });

  it("leaves query parameters out of logs and errors", async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: "warn" },
      {
        write: (line: string) => {
          lines.push(line);
        },
      },
    );
    const failing = failNextTransaction(getContainer().cradle.database);
    const storage = await openSession(
      { logger, database: failing.database },
      randomUUID(),
    );
    await commitRootEntry(storage, "one");

    failing.next = databaseError("57P01");
    await commitEntry(storage, "two");
    failing.next = databaseError("23505");
    const error: unknown = await commitWrites(storage, [], context).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(lines.join("")).toContain("Retrying");
    expect(lines.join("")).not.toContain(SECRET);
    expect(errorChain(error)).not.toContain(SECRET);
    expect(errorChain(error)).toContain("Failed query");
  });

  it("applies a commit once when its acknowledgement is lost", async () => {
    const flaky = loseNextCommitAcknowledgement(getContainer().cradle.database);
    const storage = await openStorage(flaky.database);
    await commitRootEntry(storage, "one");
    const before = await commitWrites(storage, [], context);

    flaky.armed = true;
    const entry = await commitEntry(storage, "two");

    expect(flaky.armed).toBe(false);
    expect(await entryTexts(storage)).toEqual(["one", "two"]);
    expect((await storage.entry(entry.id, context))?.commitSeq).toBe(
      before + 1,
    );
    expect(await commitWrites(storage, [], context)).toBe(before + 2);
    await storage.close(context);
  });

  it("replays a group of batches once when its acknowledgement is lost", async () => {
    const flaky = loseNextCommitAcknowledgement(getContainer().cradle.database);
    const storage = await openStorage(flaky.database);
    await commitRootEntry(storage, "one");
    const before = await commitWrites(storage, [], context);
    const entry = async (text: string) => ({
      type: "entry" as const,
      value: {
        id: await storage.mintId<EntryId>(),
        conversationId: ROOT_CONVERSATION_ID,
        kind: "test",
        data: text,
      },
    });
    const two = await entry("two");
    const three = await entry("three");

    flaky.armed = true;
    const received: [number, number][] = [];
    const result = await storage.commit(
      [[two], [three], [two]],
      (index, seq) => received.push([index, seq]),
      context,
    );

    expect(flaky.armed).toBe(false);
    expect(result.kind).toBe("refused");
    expect(result.stored).toBe(2);
    expect(received).toEqual([
      [0, before + 1],
      [1, before + 2],
    ]);
    expect(await entryTexts(storage)).toEqual(["one", "two", "three"]);
    expect(await commitWrites(storage, [], context)).toBe(before + 3);
    await storage.close(context);
  });
});

async function openSession(
  deps: Pick<Cradle, "logger" | "database">,
  sessionId: string,
) {
  const key = await createDurableSession(deps.database, sessionId);
  const session = await claimDurableSession(deps.database, {
    id: sessionId,
    key,
  });
  return PostgresDurableStorage.open(deps, session, {
    retryPolicy: FAST_RETRY,
  });
}

async function commitRootEntry(storage: PostgresDurableStorage, text: string) {
  await commitWrites(
    storage,
    [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
    context,
  );
  return commitEntry(storage, text);
}

async function commitEntry(storage: PostgresDurableStorage, text: string) {
  const entry: EntryRecord = {
    id: await storage.mintId<EntryId>(),
    conversationId: ROOT_CONVERSATION_ID,
    kind: "test",
    data: text,
  };
  await commitWrites(storage, [{ type: "entry", value: entry }], context);
  return entry;
}

async function entryTexts(storage: PostgresDurableStorage) {
  const page = await storage.scanEntries(
    { conversationId: ROOT_CONVERSATION_ID, order: "ascending" },
    100,
    undefined,
    context,
  );
  return page.items.map((entry) => entry.data);
}

async function whileTerminatingBlockedQuery<T>(
  database: Drizzle,
  table: string,
  operation: () => Promise<T>,
): Promise<T> {
  let releaseLock = () => {};
  const lockReleased = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  let lockTaken = () => {};
  const locked = new Promise<void>((resolve) => {
    lockTaken = resolve;
  });
  const holdingLock = database.transaction(async (tx) => {
    await tx.execute(sql.raw(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`));
    lockTaken();
    await lockReleased;
  });
  await locked;

  const result = operation();
  try {
    await expect
      .poll(
        async () => {
          const terminated = await database.execute(sql`
            SELECT pg_terminate_backend(pid) AS terminated
            FROM pg_stat_activity
            WHERE datname = current_database()
              AND wait_event_type = 'Lock'
              AND pid <> pg_backend_pid()
          `);
          return terminated.rows.length;
        },
        { timeout: 5000, interval: 20 },
      )
      .toBe(1);
  } finally {
    releaseLock();
    await holdingLock;
  }
  return result;
}

function loseNextCommitAcknowledgement(database: Drizzle) {
  const flaky = {
    armed: false,
    database: Object.create(database) as Drizzle,
  };
  const transaction: Drizzle["transaction"] = async (callback, config) => {
    const result = await database.transaction(callback, config);
    if (flaky.armed) {
      flaky.armed = false;
      throw new Error("Connection terminated unexpectedly");
    }
    return result;
  };
  flaky.database.transaction = transaction;
  return flaky;
}

const SECRET = "secret-param";

function databaseError(code: string) {
  return new DrizzleQueryError(
    "select 1",
    [SECRET],
    Object.assign(new Error("database error"), { code }),
  );
}

function failNextTransaction(database: Drizzle) {
  const failing = {
    next: undefined as Error | undefined,
    database: Object.create(database) as Drizzle,
  };
  const transaction: Drizzle["transaction"] = (callback, config) => {
    const next = failing.next;
    if (next !== undefined) {
      failing.next = undefined;
      return Promise.reject(next);
    }
    return database.transaction(callback, config);
  };
  failing.database.transaction = transaction;
  return failing;
}

function errorChain(error: unknown): string {
  const parts: string[] = [];
  let current = error;
  while (current instanceof Error) {
    parts.push(current.message, JSON.stringify(current));
    current = current.cause;
  }
  return parts.join("\n");
}
