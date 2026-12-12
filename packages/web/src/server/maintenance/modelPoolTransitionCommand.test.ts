import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  AgentDoc,
  configure,
  createSession,
  defineDoc,
  type JsonObject,
} from "@earendil-works/pi-durable";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import * as transition from "@/server/agents/modelPoolTransition";
import {
  durableDocumentRevisionTable,
  durableSessionTable,
} from "@/server/database/durable.schema";
import { modelPoolTable } from "@/server/database/models.schema";
import { runModelPoolTransition } from "@/server/maintenance/modelPoolTransitionCommand";
import { DURABLE_SESSION_LOCK_NAMESPACE } from "@/server/services/DurableStorageService";
import { useTestDependencies } from "@/server/testUtils";

const context = BACKGROUND_CONTEXT;
const POOL = "11111111-1111-4111-8111-111111111111";
const UNKNOWN = "22222222-2222-4222-8222-222222222222";
const PreviousSubagentsDoc = defineDoc<JsonObject>({
  kind: "app.subagents",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ agents: {} }),
  checkpointWhen: () => false,
});

describe("model pool maintenance command", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const directories: string[] = [];
  const database = () => getContainer().resolve("database");
  const environment = () => ({
    DATABASE_URL: database().$client.options.connectionString,
  });

  beforeEach(async () => {
    await nukeAppState();
    await database()
      .insert(modelPoolTable)
      .values({ id: POOL, name: "Renamed pool", isDefault: true, entries: [] });
  });
  afterAll(async () => {
    await getContainer().resolve("durableStorage").close();
    await Promise.all(
      directories.map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  async function args(
    mode: string,
    mapping: Record<string, string> = { large: POOL },
  ) {
    const directory = await mkdtemp(join(tmpdir(), "pool-transition-"));
    directories.push(directory);
    const path = join(directory, "mapping.json");
    await writeFile(path, JSON.stringify(mapping));
    return [mode, "--mapping-file", path, "--quiesced"];
  }

  async function seed(id: string, selector = "large", keepOpen = false) {
    const storage = (
      await getContainer().resolve("durableStorage").open(id)
    )._unsafeUnwrap();
    const session = createSession(storage);
    const identities = await session.commit(async (tx) => {
      const parent = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const child = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      await configure(tx, parent.id, {
        model: { provider: "tier", modelId: selector },
      });
      await configure(tx, child.id, {
        model: { provider: "tier", modelId: selector },
      });
      (await tx.doc(PreviousSubagentsDoc, parent.id))["agents"] = {
        worker: {
          conversationId: child.id,
          tier: selector,
          tools: [],
          task: "Synthetic maintenance fixture",
          spawnedAt: 0,
          reported: [],
        },
      };
      return { child: child.id };
    }, context);
    if (!keepOpen) await session.close(context);
    return { session, ...identities };
  }

  async function state() {
    return {
      sessions: await database().select().from(durableSessionTable),
      revisions: await database().select().from(durableDocumentRevisionTable),
    };
  }

  it("inspects without writes, applies under exclusive ownership and reruns idempotently", async () => {
    await seed("synthetic-session");
    const before = await state();
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toEqual({
      mode: "inspect",
      sessions: 1,
      subagents: 1,
      conversations: 2,
    });
    expect(await state()).toEqual(before);
    await expect(
      runModelPoolTransition(await args("apply"), environment()),
    ).resolves.toEqual({
      mode: "apply",
      sessions: 1,
      subagents: 1,
      conversations: 2,
    });
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toEqual({
      mode: "inspect",
      sessions: 1,
      subagents: 0,
      conversations: 0,
    });
    const repaired = await state();
    await expect(
      runModelPoolTransition(await args("apply"), environment()),
    ).resolves.toEqual({
      mode: "apply",
      sessions: 1,
      subagents: 0,
      conversations: 0,
    });
    expect(await state()).toEqual(repaired);
  });

  it("verifies initialized dependencies without mapping files or database access", async () => {
    await expect(runModelPoolTransition(["verify"], {})).resolves.toEqual({
      mode: "verify",
      sessions: 0,
      subagents: 0,
      conversations: 0,
    });
  });

  it("canonicalizes UUIDs returned by PostgreSQL before storing mapped references", async () => {
    const canonical = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await database().insert(modelPoolTable).values({
      id: canonical,
      name: "Alphabetic",
      isDefault: false,
      entries: [],
    });
    const { child } = await seed("synthetic-alphabetic");
    await runModelPoolTransition(
      await args("apply", { large: canonical.toUpperCase() }),
      environment(),
    );
    const storage = (
      await getContainer()
        .resolve("durableStorage")
        .open("synthetic-alphabetic")
    )._unsafeUnwrap();
    const read = createSession(storage);
    try {
      expect((await read.snapshot(AgentDoc, child, context))?.model).toEqual({
        provider: "pool",
        modelId: canonical,
      });
    } finally {
      await read.close(context);
    }
  });

  it("cannot write after the lock-owning connection is lost", async () => {
    await seed("synthetic-lost-lock");
    const before = await state();
    const apply = transition.applyModelPoolTransition;
    const interrupted = vi
      .spyOn(transition, "applyModelPoolTransition")
      .mockImplementationOnce(async (...args) => {
        await database().execute(
          sql`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND classid = ${DURABLE_SESSION_LOCK_NAMESPACE}::oid AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
        );
        return apply(...args);
      });
    try {
      await expect(
        runModelPoolTransition(await args("apply"), environment()),
      ).rejects.toThrow();
    } finally {
      interrupted.mockRestore();
    }
    expect(await state()).toEqual(before);
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toMatchObject({ sessions: 1, subagents: 1, conversations: 2 });
  });

  it("preflights every session before changing any of them", async () => {
    await seed("synthetic-first");
    await seed("synthetic-unmapped", "unmapped");
    const before = await state();
    await expect(
      runModelPoolTransition(await args("apply"), environment()),
    ).rejects.toThrow("no verified pool mapping");
    expect(await state()).toEqual(before);
  });

  it("resumes after a partial multi-session application without rewriting repaired sessions", async () => {
    await seed("synthetic-first");
    await seed("synthetic-second");
    const apply = transition.applyModelPoolTransition;
    const interrupted = vi
      .spyOn(transition, "applyModelPoolTransition")
      .mockImplementationOnce((...args) => apply(...args))
      .mockRejectedValueOnce(new Error("Synthetic interruption"));
    try {
      await expect(
        runModelPoolTransition(await args("apply"), environment()),
      ).rejects.toThrow("Synthetic interruption");
    } finally {
      interrupted.mockRestore();
    }
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toMatchObject({ sessions: 2, subagents: 1, conversations: 2 });
    await expect(
      runModelPoolTransition(await args("apply"), environment()),
    ).resolves.toMatchObject({ sessions: 2, subagents: 1, conversations: 2 });
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toMatchObject({ sessions: 2, subagents: 0, conversations: 0 });
  });

  it("refuses storage owned by a worker without changing metadata", async () => {
    const { session: held } = await seed("synthetic-held", "large", true);
    const before = await state();
    try {
      await expect(
        runModelPoolTransition(await args("apply"), environment()),
      ).rejects.toThrow("still owned");
      expect(await state()).toEqual(before);
    } finally {
      await held.close(context);
    }
    await expect(
      runModelPoolTransition(await args("inspect"), environment()),
    ).resolves.toMatchObject({ sessions: 1, subagents: 1 });
  });

  it("requires existing mapped pools and an explicit quiescence acknowledgement", async () => {
    await seed("synthetic-session");
    const before = await state();
    await expect(
      runModelPoolTransition(
        await args("apply", { large: UNKNOWN }),
        environment(),
      ),
    ).rejects.toThrow("no longer exists");
    const unacknowledged = (await args("inspect")).filter(
      (item) => item !== "--quiesced",
    );
    await expect(
      runModelPoolTransition(unacknowledged, environment()),
    ).rejects.toThrow("quiescence");
    expect(await state()).toEqual(before);
  });
});
