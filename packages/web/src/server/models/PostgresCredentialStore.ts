import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import { eq, sql } from "drizzle-orm";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { Drizzle, Transaction } from "@/server/database/database";
import {
  modelConnectionTable,
  modelCredentialTable,
} from "@/server/database/models.schema";
import {
  type CredentialCipher,
  CredentialUnreadableError,
} from "@/server/models/CredentialCipher";

type Executor = Drizzle | Transaction;

class NotAllowed extends Error {}

export class PostgresCredentialStore implements CredentialStore {
  constructor(
    private database: Drizzle,
    private cipher: CredentialCipher,
  ) {}

  async read(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    return this.#readable(await this.#load(this.database, providerId));
  }

  async list(
    options?: AuthOperationOptions,
  ): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    const rows = await this.database
      .select({
        providerId: modelCredentialTable.connectionId,
        type: modelCredentialTable.type,
      })
      .from(modelCredentialTable);
    return rows;
  }

  async unreadable(): Promise<ReadonlySet<string>> {
    const rows = await this.database.select().from(modelCredentialTable);
    return new Set(
      rows
        .filter((row) => this.#readable(row) === undefined)
        .map((row) => row.connectionId),
    );
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    return this.database.transaction(async (tx) => {
      await lock(tx, providerId);
      const current = this.#readable(await this.#load(tx, providerId));
      const next = await fn(current);
      if (next === undefined) return current;
      await this.put(tx, providerId, next);
      return next;
    });
  }

  async delete(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<void> {
    options?.signal?.throwIfAborted();
    await this.database.transaction((tx) => this.remove(tx, providerId));
  }

  async replaceExisting(
    providerId: ModelConnectionId,
    credential: Credential,
    allowed: () => boolean = () => true,
    afterReplace?: (tx: Transaction) => Promise<void>,
  ): Promise<boolean> {
    try {
      return await this.database.transaction(async (tx) => {
        await lock(tx, providerId);
        const [connection] = await tx
          .select({ id: modelConnectionTable.id })
          .from(modelConnectionTable)
          .where(eq(modelConnectionTable.id, providerId))
          .for("key share");
        if (connection === undefined || !allowed()) return false;
        await this.put(tx, providerId, credential);
        await afterReplace?.(tx);
        if (!allowed()) throw new NotAllowed();
        return true;
      });
    } catch (error) {
      if (error instanceof NotAllowed) return false;
      throw error;
    }
  }

  async lock(executor: Executor, providerId: string): Promise<void> {
    await lock(executor, providerId);
  }

  async lockCurrentOAuth(
    tx: Transaction,
    id: ModelConnectionId,
    access: string,
  ): Promise<boolean> {
    await lock(tx, id);
    const credential = this.#readable(await this.#load(tx, id));
    return credential?.type === "oauth" && credential.access === access;
  }

  async put(
    executor: Executor,
    providerId: string,
    credential: Credential,
  ): Promise<void> {
    const values = {
      type: credential.type,
      secret: this.cipher.encrypt(JSON.stringify(credential), providerId),
      updatedAt: new Date(),
    };
    await executor
      .insert(modelCredentialTable)
      .values({ connectionId: providerId as ModelConnectionId, ...values })
      .onConflictDoUpdate({
        target: modelCredentialTable.connectionId,
        set: values,
      });
  }

  async remove(executor: Executor, providerId: string): Promise<void> {
    await lock(executor, providerId);
    await executor
      .delete(modelCredentialTable)
      .where(
        eq(modelCredentialTable.connectionId, providerId as ModelConnectionId),
      );
  }

  async #load(executor: Executor, providerId: string) {
    const [row] = await executor
      .select()
      .from(modelCredentialTable)
      .where(
        eq(modelCredentialTable.connectionId, providerId as ModelConnectionId),
      );
    return row;
  }

  #readable(
    row: typeof modelCredentialTable.$inferSelect | undefined,
  ): Credential | undefined {
    if (row === undefined) return undefined;
    try {
      const value: unknown = JSON.parse(
        this.cipher.decrypt(row.secret, row.connectionId),
      );
      if (
        typeof value !== "object" ||
        value === null ||
        !("type" in value) ||
        value.type !== row.type
      ) {
        return undefined;
      }
      return value as Credential;
    } catch (error) {
      if (error instanceof CredentialUnreadableError) return undefined;
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  }
}

async function lock(executor: Executor, providerId: string) {
  await executor.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`model_credential:${providerId}`}, 0))`,
  );
}
