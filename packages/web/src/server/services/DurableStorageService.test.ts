import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type EntryId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { Drizzle } from "@/server/database/database";
import {
  DURABLE_SESSION_LOCK_NAMESPACE,
  DurableStorageService,
} from "@/server/services/DurableStorageService";
import {
  claimDurableSession,
  createDurableSession,
  PostgresDurableStorage,
} from "@/server/services/PostgresDurableStorage";
import { useTestDependencies } from "@/server/testUtils";

const context = BACKGROUND_CONTEXT;
const FAST_RETRY = { attempts: 3, initialDelayMs: 10, maxDelayMs: 50 };

describe("DurableStorageService", () => {
  const { getContainer } = useTestDependencies();
  const services: DurableStorageService[] = [];

  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
  });

  function newService() {
    const { logger, database } = getContainer().cradle;
    const service = new DurableStorageService(
      { logger, database },
      { retryPolicy: FAST_RETRY },
    );
    services.push(service);
    return service;
  }

  async function openStorage(
    service: DurableStorageService,
    sessionId: string,
  ) {
    return (await service.open(sessionId))._unsafeUnwrap();
  }

  it("refuses a session that another process holds", async () => {
    const sessionId = randomUUID();
    await openStorage(newService(), sessionId);

    const result = await newService().open(sessionId);

    expect(result._unsafeUnwrapErr()).toEqual({ type: "SESSION_LOCKED" });
  });

  it("refuses a session that the same process holds", async () => {
    const service = newService();
    const sessionId = randomUUID();
    await openStorage(service, sessionId);

    const result = await service.open(sessionId);

    expect(result._unsafeUnwrapErr()).toEqual({ type: "SESSION_LOCKED" });
  });

  it("opens several sessions at once", async () => {
    const service = newService();

    const first = await service.open(randomUUID());
    const second = await service.open(randomUUID());

    expect(first.isOk()).toBe(true);
    expect(second.isOk()).toBe(true);
  });

  it("releases a session when its storage closes", async () => {
    const sessionId = randomUUID();
    const storage = await openStorage(newService(), sessionId);

    await storage.close(context);

    expect((await newService().open(sessionId)).isOk()).toBe(true);
  });

  it("hands a session over when the process holding it dies", async () => {
    const database = getContainer().cradle.database;
    const sessionId = randomUUID();
    const first = await openStorage(newService(), sessionId);
    await commitEntries(first, ["one", "two"]);

    await terminateLockConnection(database, first);
    await expect
      .poll(() => commitWrites(first, [], context).then(() => "", String))
      .toContain("The lock on the durable session was lost");
    await expect(entryTexts(first)).rejects.toThrow(
      "The lock on the durable session was lost",
    );
    const second = await openStorage(newService(), sessionId);

    expect(await entryTexts(second)).toEqual(["one", "two"]);
    expect(await commitWrites(second, [], context)).toBeGreaterThan(0);
  });

  it("opens a session once when two opens race in one process", async () => {
    const service = newService();
    const sessionId = randomUUID();

    const results = await Promise.all([
      service.open(sessionId),
      service.open(sessionId),
    ]);

    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(results.filter((result) => result.isErr())).toHaveLength(1);
  });

  it("fails an open whose lock connection is lost while it opens", async () => {
    const database = getContainer().cradle.database;
    const service = newService();
    const sessionId = randomUUID();
    const sessionKey = await createDurableSession(database, sessionId);
    let releaseRow = () => {};
    const rowReleased = new Promise<void>((resolve) => {
      releaseRow = resolve;
    });
    let rowLocked = () => {};
    const locked = new Promise<void>((resolve) => {
      rowLocked = resolve;
    });
    const holdingRow = database.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT 1 FROM durable_session WHERE key = ${sessionKey} FOR UPDATE`,
      );
      rowLocked();
      await rowReleased;
    });
    await locked;

    const opening = service.open(sessionId);
    const failed = expect(opening).rejects.toThrow();
    try {
      await expect
        .poll(() => advisoryLockPid(database, sessionKey))
        .toBeDefined();
      const pid = await advisoryLockPid(database, sessionKey);
      await database.execute(sql`SELECT pg_terminate_backend(${pid})`);
    } finally {
      releaseRow();
      await holdingRow;
    }
    await failed;

    const reopened = (await service.open(sessionId))._unsafeUnwrap();
    expect(await commitWrites(reopened, [], context)).toBeGreaterThan(0);
  });

  it("reopens a session with its entries and IDs above every minted ID", async () => {
    const sessionId = randomUUID();
    const first = await openStorage(newService(), sessionId);
    await commitEntries(first, ["one", "two"]);
    const minted = await first.mintId();
    await first.close(context);

    const reopened = await openStorage(newService(), sessionId);

    expect(await entryTexts(reopened)).toEqual(["one", "two"]);
    expect(await reopened.mintId()).toBeGreaterThan(minted);
  });

  it("fences a storage opened before the current owner", async () => {
    const { database, logger } = getContainer().cradle;
    const sessionId = randomUUID();
    const key = await createDurableSession(database, sessionId);
    const stale = PostgresDurableStorage.open(
      { database, logger },
      await claimDurableSession(database, { id: sessionId, key }),
      { retryPolicy: FAST_RETRY },
    );

    const current = await openStorage(newService(), sessionId);

    await expect(commitWrites(stale, [], context)).rejects.toThrow(
      "was opened by another storage",
    );
    expect(await commitWrites(current, [], context)).toBeGreaterThan(0);
  });

  it("opens a session again after its storage closes", async () => {
    const service = newService();
    const sessionId = randomUUID();
    const storage = await openStorage(service, sessionId);

    await storage.close(context);

    expect((await service.open(sessionId)).isOk()).toBe(true);
  });

  it("opens a session again after the lock connection is lost", async () => {
    const database = getContainer().cradle.database;
    const service = newService();
    const sessionId = randomUUID();
    const lost = await openStorage(service, sessionId);
    await terminateLockConnection(database, lost);
    await expect
      .poll(() => commitWrites(lost, [], context).then(() => "", String))
      .toContain("The lock on the durable session was lost");

    const reopened = await service.open(sessionId);
    await lost.close(context);

    expect(reopened.isOk()).toBe(true);
    expect((await service.open(sessionId))._unsafeUnwrapErr()).toEqual({
      type: "SESSION_LOCKED",
    });
    expect((await newService().open(sessionId))._unsafeUnwrapErr()).toEqual({
      type: "SESSION_LOCKED",
    });
  });
});

async function commitEntries(storage: PostgresDurableStorage, texts: string[]) {
  await commitWrites(
    storage,
    [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
    context,
  );
  for (const text of texts) {
    const id = await storage.mintId<EntryId>();
    await commitWrites(
      storage,
      [
        {
          type: "entry",
          value: {
            id,
            conversationId: ROOT_CONVERSATION_ID,
            kind: "test",
            data: text,
          },
        },
      ],
      context,
    );
  }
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

async function lockHolderPid(
  database: Drizzle,
  storage: PostgresDurableStorage,
) {
  const pid = await advisoryLockPid(database, storage.sessionKey);
  if (pid === undefined) throw new Error("No connection holds the lock");
  return pid;
}

async function advisoryLockPid(database: Drizzle, sessionKey: number) {
  const result = await database.execute<{ pid: number }>(sql`
    SELECT pid FROM pg_locks
    WHERE locktype = 'advisory'
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND classid = ${DURABLE_SESSION_LOCK_NAMESPACE}
      AND objid = ${sessionKey}
      AND objsubid = 2
      AND granted
  `);
  return result.rows[0]?.pid;
}

async function terminateLockConnection(
  database: Drizzle,
  storage: PostgresDurableStorage,
) {
  const pid = await lockHolderPid(database, storage);
  await database.execute(sql`SELECT pg_terminate_backend(${pid})`);
  await expect
    .poll(async () => {
      const result = await database.execute(sql`
        SELECT 1 FROM pg_stat_activity WHERE pid = ${pid}
      `);
      return result.rows.length;
    })
    .toBe(0);
}
