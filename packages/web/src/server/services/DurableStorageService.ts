import { drizzle } from "drizzle-orm/node-postgres";
import { err, ok, type Result } from "neverthrow";
import type { PoolClient } from "pg";

import type { Cradle } from "@/server/cradle";
import {
  claimDurableSession,
  createDurableSession,
  type DurableEntryAppend,
  type OpenedDurableSession,
  PostgresDurableStorage,
  type RetryPolicy,
  retrying,
} from "@/server/services/PostgresDurableStorage";

type Deps = Pick<Cradle, "database" | "logger">;

const DEFAULT_RETRY_POLICY: RetryPolicy = {
  attempts: 5,
  initialDelayMs: 200,
  maxDelayMs: 5000,
};

export type DurableStorageOpenError = { type: "SESSION_LOCKED" };

export const DURABLE_SESSION_LOCK_NAMESPACE = 0x64_75_72_61;

type Opening = { readonly opening: true };
type SessionSlot = PostgresDurableStorage | Opening;

export class DurableStorageService {
  private lockConnection: Promise<PoolClient> | undefined;
  private connected: PoolClient | undefined;
  private readonly sessions = new Map<string, SessionSlot>();

  constructor(
    private readonly deps: Deps,
    private readonly options: {
      retryPolicy?: RetryPolicy;
      onEntryAppended?: DurableEntryAppend;
    } = {},
  ) {}

  async open(
    sessionId: string,
  ): Promise<Result<PostgresDurableStorage, DurableStorageOpenError>> {
    if (this.sessions.has(sessionId)) return err({ type: "SESSION_LOCKED" });
    const slot: Opening = { opening: true };
    this.sessions.set(sessionId, slot);
    const forget = () => {
      if (this.sessions.get(sessionId) === slot)
        this.sessions.delete(sessionId);
    };
    try {
      const sessionKey = await retrying(this.deps, this.retryPolicy(), () =>
        createDurableSession(this.deps.database, sessionId),
      );
      const connection = await this.connection();
      if (!(await tryLock(connection, sessionKey))) {
        forget();
        return err({ type: "SESSION_LOCKED" });
      }
      let session: OpenedDurableSession;
      try {
        session = await claimDurableSession(drizzle({ client: connection }), {
          id: sessionId,
          key: sessionKey,
        });
      } catch (error) {
        await unlock(connection, sessionKey).catch(() => undefined);
        if (isLockTimeout(error)) {
          forget();
          return err({ type: "SESSION_LOCKED" });
        }
        throw error;
      }
      if (
        this.connected !== connection ||
        this.sessions.get(sessionId) !== slot
      ) {
        throw new Error("The lock on the durable session was lost");
      }
      const storage: PostgresDurableStorage = PostgresDurableStorage.open(
        this.deps,
        session,
        {
          retryPolicy: this.retryPolicy(),
          ...(this.options.onEntryAppended === undefined
            ? {}
            : { onEntryAppended: this.options.onEntryAppended }),
          onClose: () =>
            this.release(sessionId, storage, connection, sessionKey),
        },
      );
      this.sessions.set(sessionId, storage);
      return ok(storage);
    } catch (error) {
      forget();
      throw error;
    }
  }

  private retryPolicy(): RetryPolicy {
    return this.options.retryPolicy ?? DEFAULT_RETRY_POLICY;
  }

  async close(): Promise<void> {
    const connection = await this.lockConnection?.catch(() => undefined);
    this.lose(new Error("The durable storage service is closed"));
    connection?.release(true);
  }

  private connection(): Promise<PoolClient> {
    if (this.lockConnection === undefined) {
      const connection = this.connect();
      this.lockConnection = connection;
      connection.catch(() => {
        if (this.lockConnection === connection) this.lockConnection = undefined;
      });
    }
    return this.lockConnection;
  }

  private async connect(): Promise<PoolClient> {
    const connection = await this.deps.database.$client.connect();
    const lost = (error: Error) => {
      if (this.connected !== connection) return;
      this.deps.logger.error(
        { err: error },
        "The durable session lock connection failed",
      );
      this.lose(
        new Error("The lock on the durable session was lost", {
          cause: error,
        }),
      );
      connection.release(true);
    };
    connection.on("error", lost);
    connection.on("end", () => {
      lost(new Error("The lock connection ended"));
    });
    try {
      await connection.query(
        "SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3; SET lock_timeout = '5s'",
      );
    } catch (error) {
      connection.release(true);
      throw error;
    }
    this.connected = connection;
    return connection;
  }

  private lose(error: Error): void {
    this.lockConnection = undefined;
    this.connected = undefined;
    for (const slot of this.sessions.values()) {
      if (slot instanceof PostgresDurableStorage) slot.fail(error);
    }
    this.sessions.clear();
  }

  private async release(
    sessionId: string,
    storage: PostgresDurableStorage,
    connection: PoolClient,
    sessionKey: number,
  ): Promise<void> {
    if (this.sessions.get(sessionId) !== storage) return;
    this.sessions.delete(sessionId);
    if (this.connected !== connection) return;
    try {
      await unlock(connection, sessionKey);
    } catch (error) {
      this.deps.logger.warn(
        { err: error, sessionId },
        "Could not release the lock on a durable session",
      );
    }
  }
}

async function tryLock(
  connection: PoolClient,
  sessionKey: number,
): Promise<boolean> {
  const result = await connection.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_lock($1, $2) AS locked",
    [DURABLE_SESSION_LOCK_NAMESPACE, sessionKey],
  );
  return result.rows[0]?.locked === true;
}

async function unlock(connection: PoolClient, sessionKey: number) {
  await connection.query("SELECT pg_advisory_unlock($1, $2)", [
    DURABLE_SESSION_LOCK_NAMESPACE,
    sessionKey,
  ]);
}

function isLockTimeout(error: unknown): boolean {
  let current = error;
  while (current instanceof Error) {
    if ("code" in current && current.code === "55P03") return true;
    current = current.cause;
  }
  return false;
}
