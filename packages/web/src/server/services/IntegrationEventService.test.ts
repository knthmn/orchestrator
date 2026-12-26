import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type {
  InboundDetails,
  IntegrationEventsInput,
} from "@/definitions/integrationEvent.defn";
import type {
  TriggerLogEntry,
  TriggerMessage,
  TriggerRunStatus,
} from "@/definitions/trigger.defn";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { ciSummaryTable } from "@/server/database/ci.schema";
import {
  durableSessionTable,
  durableSubmissionTable,
} from "@/server/database/durable.schema";
import {
  externalIdentityTable,
  gmailEventTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import {
  triggerRunTable,
  triggerTable,
} from "@/server/database/trigger.schema";
import {
  webhookRequestTable,
  webhookTable,
} from "@/server/database/webhook.schema";
import { IntegrationEventService } from "@/server/services/IntegrationEventService";
import { SecretService } from "@/server/services/SecretService";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

const START = Date.parse("2026-01-02T00:00:00.000Z");

describe("IntegrationEventService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  let agent: { id: string; address: string };
  let integrationId: string;
  let triggerId: string;
  let received = 0;

  beforeEach(async () => {
    await nukeAppState();
    received = 0;
    agent = await seededAgent(getContainer().cradle);
    ({ integrationId, triggerId } = await connection("Tracker"));
  });

  async function connection(
    name: string,
    authMode: "token" | "oauth_account" = "token",
  ) {
    const { database } = getContainer().cradle;
    const id = randomUUID();
    const trigger = randomUUID();
    await database.insert(integrationTable).values({
      id,
      kind: authMode === "token" ? "github" : "oauth",
      name,
      authMode,
      allowUnknownSenders: false,
      config: {},
    });
    await database.insert(triggerTable).values({
      id: trigger,
      name,
      kind: "webhook",
      integrationId: id,
      integrationHandler: "events",
      allowedHosts: [],
      createdBy: { type: "user", userId: "u1", name: "Ann" },
      failing: false,
    });
    await database.insert(webhookTable).values({
      triggerId: trigger,
      token: `EXAMPLE-${trigger}`,
      purpose: "",
      maxBodyBytes: 1024,
      maxRequestsPerHour: 10,
      requestCount: 0,
    });
    return { integrationId: id, triggerId: trigger };
  }

  async function event(
    run?: {
      status: TriggerRunStatus;
      log?: TriggerLogEntry[];
      messages?: TriggerMessage[];
      inbound?: InboundDetails;
      error?: string;
      response?: string;
    },
    bodySize = 2,
  ) {
    const { database } = getContainer().cradle;
    const id = randomUUID();
    received += 1;
    await database.insert(webhookRequestTable).values({
      id,
      triggerId,
      receivedAt: new Date(START + received * 1000),
      method: "POST",
      query: "",
      headers: [],
      body: Buffer.from("{}"),
      bodySize,
    });
    if (run !== undefined)
      await database.insert(triggerRunTable).values({
        id: randomUUID(),
        triggerId,
        runKey: `webhook:${id}`,
        status: run.status,
        event: { type: "webhook", requestId: id },
        messages: run.messages ?? [],
        error: run.error ?? null,
        log: run.log ?? [],
        inbound: run.inbound ?? null,
        response:
          run.response === undefined
            ? null
            : { status: 200, headers: [], body: run.response },
      });
    return id;
  }

  async function list(input: Partial<IntegrationEventsInput> = {}) {
    return (
      await getContainer().cradle.integrationEvents.list({
        integrationId,
        page: 1,
        search: "",
        outcomes: [],
        sort: "time",
        direction: "desc",
        ...input,
      })
    )._unsafeUnwrap();
  }

  function message(): TriggerMessage {
    return {
      to: agent.address,
      agentId: agent.id,
      text: "Hello",
      external: {
        externalUser: { id: "7", handle: "ann" },
        objectRef: "acme/web#1",
        kind: "comment",
      },
    };
  }

  it("takes the outcome from what happened to each message", async () => {
    const ids = {
      delivered: await event({ status: "delivered", messages: [message()] }),
      archived: await event({
        status: "delivered",
        messages: [message()],
        log: [{ type: "dropped", to: agent.address, reason: "archived" }],
      }),
      missing: await event({
        status: "delivered",
        messages: [message()],
        log: [{ type: "dropped", to: agent.address, reason: "not found" }],
      }),
      sender: await event({
        status: "empty",
        log: [
          {
            type: "unknown sender",
            externalUserId: "8",
            handle: "bob",
            objectRef: "acme/web#2",
            lookup: "failed",
            error: "Service unavailable",
          },
        ],
      }),
      owner: await event({
        status: "empty",
        log: [{ type: "not owned", objectRef: "acme/web#3" }],
      }),
      receiver: await event({
        status: "empty",
        log: [{ type: "no receiver", objectRef: "acme/web#4" }],
      }),
      archivedReceiver: await event({
        status: "empty",
        log: [
          {
            type: "no receiver",
            objectRef: "acme/web#4",
            reason: "archived",
          },
        ],
      }),
      noAppCredential: await event({
        status: "empty",
        log: [
          { type: "no integration", routingKey: "5", reason: "not minted" },
        ],
      }),
      partlyDropped: await event({
        status: "delivered",
        messages: [message(), message()],
        log: [{ type: "dropped", to: agent.address, reason: "archived" }],
      }),
      connection: await event({
        status: "empty",
        log: [{ type: "no integration", routingKey: "5", reason: "no match" }],
      }),
      rejected: await event({
        status: "failed",
        error: "SyntaxError",
        inbound: { reason: "invalid body" },
      }),
      olderRejected: await event({
        status: "empty",
        response: "Invalid signature",
      }),
      failed: await event({ status: "failed", error: "GitHub answered 502." }),
      waiting: await event({ status: "pending", messages: [message()] }),
      unprocessed: await event(),
      ignored: await event({
        status: "empty",
        inbound: { reason: "own action" },
      }),
      silent: await event({ status: "empty" }),
      dropped: await event(undefined, 50),
    };
    const { events, total } = await list({
      outcomes: [
        "delivered",
        "skipped",
        "rejected",
        "failed",
        "pending",
        "ignored",
        "not recorded",
      ],
    });
    expect(total).toBe(18);
    const found = Object.fromEntries(
      Object.entries(ids).map(([name, id]) => {
        const row = events.find((item) => item.id === id);
        return [name, [row?.outcome, row?.reason, row?.error]];
      }),
    );
    expect(found).toEqual({
      delivered: ["delivered", null, null],
      archived: ["skipped", "agent archived", null],
      missing: ["skipped", "agent missing", null],
      sender: ["skipped", "unknown sender", "Service unavailable"],
      owner: ["skipped", "no owner", null],
      receiver: ["skipped", "no event agent", null],
      archivedReceiver: ["skipped", "agent archived", null],
      noAppCredential: ["skipped", "no app credential", null],
      partlyDropped: ["delivered", null, null],
      connection: ["skipped", "no connection", null],
      rejected: ["rejected", "invalid body", null],
      olderRejected: ["rejected", "invalid signature", null],
      failed: ["failed", null, "GitHub answered 502."],
      waiting: ["pending", null, null],
      unprocessed: ["pending", null, null],
      ignored: ["ignored", "own action", null],
      silent: ["not recorded", null, null],
      dropped: ["not recorded", null, null],
    });
    expect(events.find((item) => item.id === ids.delivered)).toMatchObject({
      agentIds: [agent.id],
      sender: { id: "7", handle: "ann" },
      objectRef: "acme/web#1",
      receivedAt: new Date(START + 1000),
    });
    expect(events.find((item) => item.id === ids.sender)).toMatchObject({
      lookup: "failed",
      sender: { id: "8", handle: "bob" },
      agentIds: [],
    });
  });

  it("hides ignored events until asked and keeps unrecorded ones", async () => {
    await event({ status: "empty", inbound: { reason: "setup" } });
    const silent = await event({ status: "empty" });
    expect((await list()).events.map((row) => row.id)).toEqual([silent]);
    expect((await list({ outcomes: ["ignored"] })).total).toBe(1);
    const { integrationEvents } = getContainer().cradle;
    await event({ status: "empty", inbound: { reason: "setup" } });
    expect(
      (await integrationEvents.latest(integrationId))._unsafeUnwrap()?.id,
    ).toBe(silent);
  });

  it("searches, sorts and pages", async () => {
    const { database } = getContainer().cradle;
    const now = new Date();
    await database.insert(userTable).values({
      id: "u-ann",
      name: "Ann",
      email: "ann@example.test",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await database.insert(externalIdentityTable).values({
      kind: "github",
      externalUserId: "7",
      userId: "u-ann",
    });
    const ann = await event({ status: "delivered", messages: [message()] });
    const percent = await event({
      status: "empty",
      inbound: { objectRef: "acme/web#9", objectLabel: "100% done" },
    });
    const search = async (text: string) =>
      (await list({ search: text })).events.map((row) => row.id);
    expect(await search("ANN@example")).toEqual([ann]);
    expect(await search("100%")).toEqual([percent]);
    expect(await search("_")).toEqual([]);
    expect(
      (await list({ sort: "sender", direction: "asc" })).events.map(
        (row) => row.id,
      ),
    ).toEqual([ann, percent]);
    for (let index = 0; index < 20; index += 1) await event();
    const second = await list({ page: 2 });
    expect(second.total).toBe(22);
    expect(second.events.map((row) => row.id)).toEqual([percent, ann]);
  });

  it("lists CI summaries with what happened to each", async () => {
    const { database, integrationEvents, secrets } = getContainer().cradle;
    const other = await connection("Other");
    const rejected = await event({
      status: "empty",
      response: "Invalid signature",
    });
    const summary = async (
      status: (typeof ciSummaryTable.$inferInsert)["status"],
      agentId: string | null,
      values: Partial<typeof ciSummaryTable.$inferInsert> = {},
    ) => {
      const id = randomUUID();
      received += 1;
      await database.insert(ciSummaryTable).values({
        id,
        integrationId,
        objectRef: "acme/web#8",
        sha: `${String(received)}abcdef0123`,
        fingerprint: id,
        agentId,
        status,
        runs: [],
        text: "CI passed for acme/web#8.",
        createdAt: new Date(START + received * 1000),
        ...values,
      });
      return id;
    };
    const sent = await summary("sent", agent.id);
    const deleted = await summary("sent", null);
    const limited = await summary("limited", null);
    const undelivered = await summary("undelivered", null);
    const sending = await summary("sending", null);
    await summary("sent", agent.id, { integrationId: other.integrationId });

    const page = await list({ direction: "asc" });
    expect(page.total).toBe(6);
    expect(
      page.events.map((row) => [row.id, row.outcome, row.reason, row.agentIds]),
    ).toEqual([
      [rejected, "rejected", "invalid signature", []],
      [sent, "delivered", null, [agent.id]],
      [deleted, "delivered", "agent missing", []],
      [limited, "skipped", "ci limit", []],
      [undelivered, "not recorded", null, []],
      [sending, "pending", null, []],
    ]);
    expect(
      (await list({ outcomes: ["skipped"] })).events.map((row) => row.id),
    ).toEqual([limited]);
    expect((await list({ search: "2abcdef" })).events[0]?.id).toBe(sent);
    expect((await list({ search: "commit 2abcdef" })).total).toBe(1);
    expect((await list({ search: "ci summary" })).total).toBe(5);
    const named = await event({
      status: "delivered",
      messages: [message()],
    });
    const bySender = async (direction: "asc" | "desc") =>
      (await list({ sort: "sender", direction })).events.map((row) => row.id);
    expect((await bySender("asc"))[0]).toBe(named);
    expect((await bySender("desc")).slice(-2)).toEqual([named, rejected]);
    await database
      .delete(webhookRequestTable)
      .where(eq(webhookRequestTable.id, named));
    expect(
      (await integrationEvents.latest(integrationId))._unsafeUnwrap()?.id,
    ).toBe(rejected);

    const secret = "EXAMPLE-ci-secret-value";
    const hidden = await summary("sent", agent.id, {
      objectRef: `acme/${secret}#9`,
      sha: secret,
      text: `CI passed. ${secret}`,
    });
    secrets.redactor.add("example", secret);
    expect(await list({ search: secret })).toMatchObject({
      events: [],
      total: 0,
    });
    const details = (
      await integrationEvents.get(integrationId, hidden)
    )._unsafeUnwrap();
    expect(details.ciSummary).toContain("CI passed.");
    expect(JSON.stringify(details)).not.toContain(secret);
  });

  it("keeps connections apart and names the one that routed", async () => {
    const other = await connection("Second");
    const routed = await event({
      status: "empty",
      inbound: { routedIntegrationId: other.integrationId },
      log: [{ type: "no receiver", objectRef: "acme/web#1" }],
    });
    expect((await list()).events[0]?.routedThrough).toEqual({
      id: other.integrationId,
      name: "Second",
    });
    expect((await list({ integrationId: other.integrationId })).total).toBe(0);
    const { integrationEvents } = getContainer().cradle;
    expect(
      (
        await integrationEvents.get(other.integrationId, routed)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "EVENT_NOT_FOUND" });
    expect(
      (await integrationEvents.get(integrationId, routed))._unsafeUnwrap().log,
    ).toHaveLength(1);
    expect(
      (await integrationEvents.get(randomUUID(), routed))._unsafeUnwrapErr(),
    ).toEqual({ type: "INTEGRATION_NOT_FOUND" });
  });

  it("reports the last refused request without a row", async () => {
    const { database, webhooks } = getContainer().cradle;
    expect((await list()).lastRefusal).toBeNull();
    const at = new Date(START);
    const refused = await webhooks.receive(
      {
        token: `EXAMPLE-${triggerId}`,
        method: "POST",
        query: "",
        headers: [],
        contentLength: 5000,
        body: null,
      },
      at,
    );
    expect(refused._unsafeUnwrapErr().type).toBe("BODY_TOO_LARGE");
    expect(await list()).toMatchObject({
      total: 0,
      lastRefusal: { at, reason: "too large" },
    });
    await database
      .update(triggerTable)
      .set({ pausedAt: at })
      .where(eq(triggerTable.id, triggerId));
    await webhooks.receive(
      {
        token: `EXAMPLE-${triggerId}`,
        method: "POST",
        query: "",
        headers: [],
        contentLength: 1,
        body: null,
      },
      at,
    );
    expect((await list()).lastRefusal?.reason).toBe("paused");
    await webhooks.receive(
      {
        token: `EXAMPLE-${triggerId}`,
        method: "POST",
        query: "",
        headers: [],
        contentLength: 1,
        body: null,
      },
      new Date(START - 1000),
    );
    expect((await list()).lastRefusal?.at).toEqual(at);
  });

  it("lists earlier Gmail messages once, from the messages that woke an agent", async () => {
    const { database } = getContainer().cradle;
    const gmail = await connection("Mail", "oauth_account");
    const id = gmail.integrationId;
    const [recipient] = await database
      .select({ session: agentTable.deskSessionId })
      .from(agentTable)
      .where(eq(agentTable.id, agent.id));
    const [session] = await database
      .insert(durableSessionTable)
      .values({
        id: recipient?.session ?? "",
        epoch: 1,
        nextId: 1,
        nextSeq: 1,
      })
      .returning();
    for (const [index, name] of ["old", "both"].entries())
      await database.insert(durableSubmissionTable).values({
        sessionKey: session?.key ?? 0,
        id: index + 1,
        conversationId: 1,
        requestId: JSON.stringify(`gmail:${id}:${name}`),
        status: "done",
        record: "{}",
      });
    for (const [index, name] of ["old", "both", "not accepted"].entries())
      await database.insert(deskMessageTable).values({
        recipientAgentId: agent.id,
        sender: {
          type: "external",
          integrationId: id,
          kind: "gmail",
          externalUser: { id: "ann@example.test", displayName: "Ann" },
          objectRef: `gmail:${id}/message/${name}`,
          eventKind: "gmail_message",
        },
        text: "Hi",
        quoteIds: [],
        requestId: `gmail:${id}:${name}`,
        sentAt: new Date(START + index),
      });
    await database.insert(gmailEventTable).values([
      {
        integrationId: id,
        messageId: "both",
        receivedAt: new Date(START + 10),
        outcome: "delivered",
        agentId: agent.id,
      },
      {
        integrationId: id,
        messageId: "skipped",
        receivedAt: new Date(START + 20),
        senderAddress: "bob@example.test",
        outcome: "skipped",
        reason: "no event agent",
      },
    ]);
    const page = await list({ integrationId: id });
    expect(page.events.map((row) => [row.id, row.outcome])).toEqual([
      ["skipped", "skipped"],
      ["both", "delivered"],
      ["old", "delivered"],
    ]);
    expect(page.events[2]).toMatchObject({
      sender: { id: "ann@example.test", displayName: "Ann" },
      agentIds: [agent.id],
    });
    const searched = async (search: string) =>
      (await list({ integrationId: id, search })).events.map((row) => row.id);
    expect(await searched("ann@")).toEqual(["old"]);
    expect(await searched("BOB@")).toEqual(["skipped"]);
    await database.insert(gmailEventTable).values({
      integrationId: id,
      messageId: "no address",
      receivedAt: new Date(START + 30),
      senderName: "Aaron",
      outcome: "skipped",
      reason: "unknown sender",
    });
    expect(await searched("aaron")).toEqual([]);
    const bySender = async (direction: "asc" | "desc") =>
      (await list({ integrationId: id, sort: "sender", direction })).events.map(
        (row) => row.id,
      );
    expect(await bySender("asc")).toEqual([
      "old",
      "skipped",
      "no address",
      "both",
    ]);
    expect(await bySender("desc")).toEqual([
      "skipped",
      "old",
      "no address",
      "both",
    ]);
    await database
      .delete(gmailEventTable)
      .where(eq(gmailEventTable.messageId, "no address"));
    expect(page.recordedSince).toBeNull();
    const recent = new Date(Date.now() - 86_400_000);
    await database
      .update(gmailEventTable)
      .set({ receivedAt: recent })
      .where(eq(gmailEventTable.integrationId, id));
    expect((await list({ integrationId: id })).recordedSince).toEqual(recent);
  });

  describe("a secret value in a stored event", () => {
    const value = 'late"sentinel';
    const actor = { kind: "person" as const, id: "u1", name: "Ann" };

    async function storedEvent() {
      return event({
        status: "failed",
        error: `Refused ${value}`,
        response: `Echo ${value}`,
        inbound: {
          externalUser: { id: "7", handle: `ann-${value}` },
          objectRef: `acme/${value}#1`,
          objectLabel: `Uses ${value}`,
        },
        log: [
          { type: "console", text: `Got ${value}` },
          {
            type: "fetch",
            method: "GET",
            url: `https://example.test/${value}`,
            durationMs: 1,
            error: `Failed ${value}`,
          },
          { type: "ci", outcome: "tracked", objectRefs: [`acme/${value}#1`] },
        ],
      });
    }

    async function shown(id: string) {
      const { integrationEvents } = getContainer().cradle;
      return {
        list: (await list()).events,
        latest: (await integrationEvents.latest(integrationId))._unsafeUnwrap(),
        details: (
          await integrationEvents.get(integrationId, id)
        )._unsafeUnwrap(),
      };
    }

    async function writePrivate(change: {
      set?: { name: string; value: string }[];
      remove?: string[];
    }) {
      const { database, secrets } = getContainer().cradle;
      await database.transaction((tx) =>
        secrets.writePrivateSecrets(tx, {
          triggerId,
          purpose: "handler",
          set: change.set ?? [],
          remove: change.remove ?? [],
          setBy: actor,
        }),
      );
    }

    const hidden = (view: unknown) =>
      !JSON.stringify(view).includes(JSON.stringify(value).slice(1, -1));

    it("is hidden everywhere when it is saved after the event", async () => {
      const id = await storedEvent();
      expect(hidden(await shown(id))).toBe(false);
      await writePrivate({ set: [{ name: "token", value }] });
      const view = await shown(id);
      expect(hidden(view)).toBe(true);
      expect(view.details).toMatchObject({
        outcome: "failed",
        error: "Refused [secret token]",
        objectRef: "acme/[secret token]#1",
        objectLabel: "Uses [secret token]",
        response: { status: 200, body: "Echo [secret token]" },
        log: [
          { type: "console", text: "Got [secret token]" },
          { type: "fetch", method: "GET", error: "Failed [secret token]" },
          {
            type: "ci",
            outcome: "tracked",
            objectRefs: ["acme/[secret token]#1"],
          },
        ],
      });
    });

    it("stays hidden after it is replaced or deleted", async () => {
      const id = await storedEvent();
      await writePrivate({ set: [{ name: "token", value }] });
      await writePrivate({ set: [{ name: "token", value: "another-value" }] });
      expect(hidden(await shown(id))).toBe(true);
      await writePrivate({ remove: ["token"] });
      expect(hidden(await shown(id))).toBe(true);
    });

    async function shownAfterRestart(id: string) {
      const { database, secretCipher, integrations } = getContainer().cradle;
      const secrets = new SecretService({ database, secretCipher });
      await secrets.loadRedactions();
      const events = new IntegrationEventService({
        database,
        integrations,
        secrets,
      });
      return (await events.get(integrationId, id))._unsafeUnwrap();
    }

    it("is hidden after a restart only while it is still saved", async () => {
      const id = await storedEvent();
      await writePrivate({ set: [{ name: "token", value }] });
      expect(hidden(await shownAfterRestart(id))).toBe(true);
      await writePrivate({ set: [{ name: "token", value: "another-value" }] });
      expect(hidden(await shownAfterRestart(id))).toBe(false);
      await writePrivate({ remove: ["token"] });
      expect(hidden(await shownAfterRestart(id))).toBe(false);
    });

    it("is not found by search, count or sort once it is saved", async () => {
      const own = "searched-sentinel";
      const named = (handle: string, label: string) =>
        event({
          status: "empty",
          inbound: {
            externalUser: { id: handle, handle },
            objectLabel: label,
          },
        });
      const masked = await named(`zz-${own}`, `zz ${own}`);
      const plain = await named("zz-[t", "zz [t");
      const search = async (text: string) => {
        const page = await list({ search: text });
        return [page.total, page.events.map((row) => row.id)];
      };
      const sorted = async (sort: "sender" | "object") =>
        (await list({ sort, direction: "asc" })).events.map((row) => row.id);
      expect(await search(own)).toEqual([1, [masked]]);
      expect(await sorted("sender")).toEqual([plain, masked]);
      await writePrivate({ set: [{ name: "token", value: own }] });
      expect(await search(own)).toEqual([0, []]);
      expect(await search("SENTIN")).toEqual([0, []]);
      expect(await search("[secret TOKEN]")).toEqual([1, [masked]]);
      expect(await sorted("sender")).toEqual([masked, plain]);
      expect(await sorted("object")).toEqual([masked, plain]);
    });

    it("pages and counts search results", async () => {
      const ids: string[] = [];
      for (let index = 0; index < 21; index += 1)
        ids.unshift(
          await event({
            status: "empty",
            inbound: { objectLabel: "Same title" },
          }),
        );
      await event({ status: "empty", inbound: { objectLabel: "Other" } });
      const first = await list({ search: "same" });
      expect(first.total).toBe(21);
      expect(first.events.map((row) => row.id)).toEqual(ids.slice(0, 20));
      const second = await list({ search: "same", page: 2 });
      expect(second.total).toBe(21);
      expect(second.events.map((row) => row.id)).toEqual(ids.slice(20));
      const past = await list({ search: "same", page: 3 });
      expect([past.total, past.events]).toEqual([21, []]);
    });

    it("keeps fixed values when a secret has the same text", async () => {
      const id = await event({
        status: "empty",
        inbound: { reason: "setup" },
        log: [{ type: "dropped", to: agent.address, reason: "archived" }],
      });
      await writePrivate({
        set: ["setup", "dropped", "archived", "ignored"].map((text) => ({
          name: `s-${text}`,
          value: text,
        })),
      });
      expect((await shown(id)).details).toMatchObject({
        outcome: "ignored",
        reason: "setup",
        log: [{ type: "dropped", reason: "archived" }],
      });
    });
  });
});
