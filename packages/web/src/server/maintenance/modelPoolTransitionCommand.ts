import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createSession, type Session } from "@earendil-works/pi-durable";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { pino } from "pino";
import * as z from "zod";

import { ModelPoolId } from "@/definitions/modelPool.defn";
import {
  applyModelPoolTransition,
  inspectModelPoolTransition,
  type ModelPoolTransitionSummary,
} from "@/server/agents/modelPoolTransition";
import { getDatabase } from "@/server/database/database";
import { durableSessionTable } from "@/server/database/durable.schema";
import { modelPoolTable } from "@/server/database/models.schema";
import { relations } from "@/server/database/schema";
import { DURABLE_SESSION_LOCK_NAMESPACE } from "@/server/services/DurableStorageService";
import { PostgresDurableStorage } from "@/server/services/PostgresDurableStorage";

const MappingFile = z.record(
  z.string().min(1),
  ModelPoolId.transform((id) => id.toLowerCase()),
);

export async function runModelPoolTransition(
  args: string[],
  environment: { DATABASE_URL?: string | undefined },
): Promise<ModelPoolTransitionSummary & { mode: string; sessions: number }> {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "mapping-file": { type: "string" },
      quiesced: { type: "boolean", default: false },
    },
  });
  const mode = parsed.positionals[0];
  const mappingFile = parsed.values["mapping-file"];
  if (
    mode === "verify" &&
    parsed.positionals.length === 1 &&
    mappingFile === undefined &&
    !parsed.values.quiesced
  ) {
    return { mode, sessions: 0, subagents: 0, conversations: 0 };
  }
  if (
    parsed.positionals.length !== 1 ||
    (mode !== "inspect" && mode !== "apply") ||
    mappingFile === undefined ||
    !parsed.values.quiesced ||
    environment.DATABASE_URL === undefined
  ) {
    throw new Error(
      "Invalid maintenance command or missing quiescence acknowledgement",
    );
  }
  const mapping = new Map(
    Object.entries(
      MappingFile.parse(JSON.parse(await readFile(mappingFile, "utf8"))),
    ),
  );
  const logger = pino({ level: "silent" });
  const database = getDatabase({ logger }, environment.DATABASE_URL);
  const guard = await database.$client
    .connect()
    .catch(async (error: unknown) => {
      await database.$client.end();
      throw error;
    });
  const sessions: Session[] = [];
  const stores: PostgresDurableStorage[] = [];
  const boundDatabase = drizzle({ client: guard, relations });
  let ownershipLost: Error | undefined;
  const loseOwnership = () => {
    ownershipLost ??= new Error("Maintenance database ownership was lost");
    for (const store of stores) store.fail(ownershipLost);
  };
  const assertOwnership = () => {
    if (ownershipLost !== undefined) throw ownershipLost;
  };
  guard.on("error", loseOwnership);
  guard.on("end", loseOwnership);
  try {
    const targets = [...new Set(mapping.values())];
    if (targets.length === 0) throw new Error("The verified mapping is empty");
    const pools = await boundDatabase
      .select({ id: modelPoolTable.id })
      .from(modelPoolTable)
      .where(inArray(modelPoolTable.id, targets));
    if (pools.length !== targets.length) {
      throw new Error("A mapped pool no longer exists");
    }
    const rows = await boundDatabase
      .select()
      .from(durableSessionTable)
      .orderBy(durableSessionTable.key);
    for (const row of rows) {
      const lock = await guard.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1, $2) AS locked",
        [DURABLE_SESSION_LOCK_NAMESPACE, row.key],
      );
      if (lock.rows[0]?.locked !== true) {
        throw new Error("A durable session is still owned by a worker");
      }
    }
    const latest = await boundDatabase
      .select()
      .from(durableSessionTable)
      .orderBy(durableSessionTable.key);
    if (
      latest.length !== rows.length ||
      latest.some((row, index) => row.key !== rows[index]?.key)
    ) {
      throw new Error(
        "The session inventory changed while acquiring maintenance ownership",
      );
    }
    for (const row of latest) {
      assertOwnership();
      const store = PostgresDurableStorage.open(
        { database: boundDatabase, logger },
        { id: row.id, key: row.key, epoch: row.epoch, nextId: row.nextId },
        { retryPolicy: { attempts: 1, initialDelayMs: 0, maxDelayMs: 0 } },
      );
      stores.push(store);
      sessions.push(createSession(store));
    }
    const result = {
      mode,
      sessions: sessions.length,
      subagents: 0,
      conversations: 0,
    };
    for (const session of sessions) {
      assertOwnership();
      const inspected = await inspectModelPoolTransition(
        session,
        mapping,
        BACKGROUND_CONTEXT,
      );
      result.subagents += inspected.subagents;
      result.conversations += inspected.conversations;
    }
    if (mode === "apply") {
      for (const session of sessions) {
        assertOwnership();
        await applyModelPoolTransition(session, mapping, BACKGROUND_CONTEXT);
      }
      for (const session of sessions) {
        assertOwnership();
        const remaining = await inspectModelPoolTransition(
          session,
          mapping,
          BACKGROUND_CONTEXT,
        );
        if (remaining.subagents !== 0 || remaining.conversations !== 0) {
          throw new Error("The model-pool transition is incomplete");
        }
      }
    }
    assertOwnership();
    return result;
  } finally {
    try {
      await Promise.all(
        sessions.map((session) => session.close(BACKGROUND_CONTEXT)),
      );
    } finally {
      try {
        if (ownershipLost === undefined)
          await guard.query("SELECT pg_advisory_unlock_all()");
      } finally {
        guard.removeListener("error", loseOwnership);
        guard.removeListener("end", loseOwnership);
        guard.release(ownershipLost !== undefined);
        await database.$client.end();
      }
    }
  }
}
