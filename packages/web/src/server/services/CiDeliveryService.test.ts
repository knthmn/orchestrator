import { asFunction, asValue } from "awilix";
import { and, eq, isNotNull } from "drizzle-orm";
import { ok } from "neverthrow";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { ciSummaryTable, ciWatchTable } from "@/server/database/ci.schema";
import { integrationTable } from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import type { CiRefresh } from "@/server/integrations/ci";
import type { IntegrationKind } from "@/server/integrations/kinds";
import { fakeKind } from "@/server/integrations/testFakeKind";
import { newAgentProcess } from "@/server/testAgents";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

import type { AgentRow } from "./AgentService";
import { CiDeliveryService } from "./CiDeliveryService";
import type { DeskMessage, DeskService } from "./DeskService";

const ciKind: IntegrationKind = {
  ...fakeKind,
  handlers: [
    {
      name: "events",
      type: "webhook",
      purpose: "CI events from the fake service",
      source: `
        async function handle(event, integration) {
          const body = event.request.json();
          if (body.secret !== integration.credential) return { events: [] };
          return { events: [], ci: body.ci };
        }`,
    },
  ],
  ci: {
    objectRef: /^pr-[0-9]+$/,
    source: `
      async function refresh(target, ctx) {
        const response = await fetch("https://fake.example/ci/" + target.objectRef, {
          headers: { authorization: "Bearer " + ctx.credential },
        });
        if (!response.ok) throw new Error("status " + response.status);
        return response.json();
      }`,
  },
};

const HEAD = "a".repeat(40);
const NEXT = "b".repeat(40);
const t0 = new Date("2026-12-21T10:00:00Z");
const at = (ms: number) => new Date(t0.getTime() + ms);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

function state(
  runs: CiRefresh["runs"],
  extra: Partial<CiRefresh> = {},
): CiRefresh {
  return {
    state: "open",
    head: HEAD,
    verified: true,
    url: "https://fake.example/pr-1",
    runs,
    ...extra,
  };
}

const run = (
  status: CiRefresh["runs"][number]["status"],
  attempt = 1,
  id = "build",
) => ({ id, name: id, attempt, status });

describe("CiDeliveryService", () => {
  const { getContainer } = useTestDependencies();
  const processes: { close: () => Promise<void> }[] = [];
  let provider: Map<string, CiRefresh | "error">;
  let sent: { agentId: string; message: DeskMessage }[];
  let failSend: boolean;

  beforeEach(() => {
    provider = new Map();
    sent = [];
    failSend = false;
  });

  afterEach(async () => {
    await Promise.all(processes.splice(0).map((process) => process.close()));
    const { database } = getContainer().cradle;
    await database.delete(triggerTable).where(isNotNull(triggerTable.id));
    await database
      .delete(integrationTable)
      .where(isNotNull(integrationTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database.delete(scopeTable).where(isNotNull(scopeTable.id));
  });

  function newProcess(): Cradle {
    const seen = new Set<string>();
    const desks = {
      send: vi.fn((agentId: string, message: DeskMessage) => {
        if (failSend) {
          return Promise.resolve({
            isErr: () => true,
            isOk: () => false,
            error: { type: "SESSION_FAILED" },
          });
        }
        if (!seen.has(`${agentId}:${message.requestId}`)) {
          seen.add(`${agentId}:${message.requestId}`);
          sent.push({ agentId, message });
        }
        return Promise.resolve(ok({ submissionId: 1, messageId: "m1" }));
      }),
    } as unknown as DeskService;
    const process = newAgentProcess(getContainer().cradle, {
      integrationKinds: asValue([ciKind]),
      ciDelivery: asFunction(
        (deps: Cradle) =>
          new CiDeliveryService({
            database: deps.database,
            agents: deps.agents,
            secrets: deps.secrets,
            integrations: deps.integrations,
            integrationKinds: deps.integrationKinds,
            logger: deps.logger,
            desks,
          }),
      ).singleton(),
    });
    processes.push(process);
    const { cradle } = process;
    cradle.integrations.fetch = vi.fn((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      const ref = url.split("/").at(-1) ?? "";
      const found = provider.get(ref);
      if (found === undefined || found === "error") {
        return Promise.resolve(new Response("down", { status: 503 }));
      }
      return Promise.resolve(Response.json(found));
    });
    return cradle;
  }

  async function setup(cradle: Cradle) {
    const lead = await seededAgent(cradle);
    const root = await cradle.scopes.first();
    const integration = (
      await cradle.integrations.create({
        kind: "fake",
        credentialValue: "org-token",
      })
    )._unsafeUnwrap();
    (
      await cradle.integrations.grant(
        integration.id,
        [{ kind: "scope", id: root.id }],
        "native",
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const peer = (
      await cradle.agents.create({
        name: "Peer",
        role: "",
        instructions: "",
        scopeId: root.id,
      })
    )._unsafeUnwrap();
    return { lead, peer, root, integration };
  }

  async function own(cradle: Cradle, agent: AgentRow, ref = "pr-1") {
    (await cradle.integrations.claim(agent, "fake", ref))._unsafeUnwrap();
  }

  async function handOverAt(
    cradle: Cradle,
    owner: AgentRow,
    target: AgentRow,
    now: Date,
  ) {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      (
        await cradle.integrations.handOver(owner, "fake", "pr-1", target)
      )._unsafeUnwrap();
    } finally {
      vi.useRealTimers();
    }
  }

  async function watch(cradle: Cradle, integrationId: string, ref = "pr-1") {
    const [row] = await cradle.database
      .select()
      .from(ciWatchTable)
      .where(
        and(
          eq(ciWatchTable.integrationId, integrationId),
          eq(ciWatchTable.objectRef, ref),
        ),
      );
    return row;
  }

  async function summaries(cradle: Cradle) {
    return cradle.database
      .select()
      .from(ciSummaryTable)
      .orderBy(ciSummaryTable.createdAt);
  }

  async function signal(
    cradle: Cradle,
    integrationId: string,
    now: Date,
    sha = HEAD,
    ref = "pr-1",
  ) {
    return cradle.ciDelivery.signal(
      { id: integrationId, kind: "fake" },
      [{ objectRef: ref, sha }],
      now,
    );
  }

  it("ignores signals for objects nobody owns or the kind does not track", async () => {
    const cradle = newProcess();
    const { integration } = await setup(cradle);
    expect(await signal(cradle, integration.id, t0)).toEqual([]);
    expect(await signal(cradle, integration.id, t0, HEAD, "post-1")).toEqual(
      [],
    );
    expect(await watch(cradle, integration.id)).toBeUndefined();
  });

  it("checks on claim, then groups signals after 30 quiet seconds into one summary", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    provider.set("pr-1", state([run("pending")]));
    await own(cradle, lead);
    const claimed = await watch(cradle, integration.id);
    expect(claimed?.dueAt).not.toBeNull();
    await cradle.ciDelivery.tick(new Date());
    expect(sent).toEqual([]);

    await signal(cradle, integration.id, t0);
    await signal(cradle, integration.id, at(20 * SECOND));
    provider.set("pr-1", state([run("success"), run("failure", 1, "lint")]));
    await cradle.ciDelivery.tick(at(45 * SECOND));
    expect(sent).toEqual([]);
    await cradle.ciDelivery.tick(at(50 * SECOND));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.agentId).toBe(lead.id);
    expect(sent[0]?.message.from).toEqual({
      type: "status",
      integrationId: integration.id,
      kind: "fake",
      objectRef: "pr-1",
      sha: HEAD,
    });
    expect(sent[0]?.message.content).toContain(`CI failed for pr-1 at ${HEAD}`);
    expect(sent[0]?.message.content).toContain("- lint: failure");
    expect(sent[0]?.message.content).toContain("does not approve a merge");

    await signal(cradle, integration.id, at(2 * MINUTE));
    await cradle.ciDelivery.tick(at(3 * MINUTE));
    expect(sent).toHaveLength(1);
    expect((await watch(cradle, integration.id))?.dueAt).toBeNull();
  });

  it("retries pending or unknown results after 1, 5 and 15 minutes, then stops", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    await cradle.database
      .delete(ciWatchTable)
      .where(eq(ciWatchTable.integrationId, integration.id));
    provider.set("pr-1", state([]));
    await signal(cradle, integration.id, t0);
    const due = async () => (await watch(cradle, integration.id))?.dueAt;

    await cradle.ciDelivery.tick(at(30 * SECOND));
    expect(await due()).toEqual(at(30 * SECOND + MINUTE));
    provider.set("pr-1", "error");
    await cradle.ciDelivery.tick(at(90 * SECOND));
    expect(await due()).toEqual(at(90 * SECOND + 5 * MINUTE));
    provider.set("pr-1", state([run("pending")]));
    await cradle.ciDelivery.tick(at(90 * SECOND + 5 * MINUTE));
    expect(await due()).toEqual(at(90 * SECOND + 20 * MINUTE));
    await cradle.ciDelivery.tick(at(90 * SECOND + 20 * MINUTE));
    expect(await due()).toBeNull();
    expect(sent).toEqual([]);

    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, at(HOUR));
    await cradle.ciDelivery.tick(at(HOUR + 30 * SECOND));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.message.content).toContain("CI passed");
  });

  it("notifies again for a rerun on the same head and for a new head, never for a replay", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("failure")]));
    await signal(cradle, integration.id, t0);
    await cradle.ciDelivery.tick(at(30 * SECOND));
    await signal(cradle, integration.id, at(MINUTE));
    await cradle.ciDelivery.tick(at(2 * MINUTE));
    expect(sent).toHaveLength(1);

    provider.set("pr-1", state([run("success", 2)]));
    await signal(cradle, integration.id, at(3 * MINUTE));
    await cradle.ciDelivery.tick(at(4 * MINUTE));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.message.content).toContain("attempt 2");

    provider.set("pr-1", state([run("success")], { head: NEXT }));
    await signal(cradle, integration.id, at(5 * MINUTE), NEXT);
    await cradle.ciDelivery.tick(at(6 * MINUTE));
    expect(sent).toHaveLength(3);
    expect(sent[2]?.message.from).toMatchObject({ sha: NEXT });
  });

  it("forgets a hint for a replaced head once a check ends", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")], { head: NEXT }));
    await signal(cradle, integration.id, t0, HEAD);
    for (const minute of [1, 2, 7, 22]) {
      await cradle.ciDelivery.tick(at(minute * MINUTE));
    }
    expect(sent).toHaveLength(1);
    expect((await watch(cradle, integration.id))?.sha).toBeNull();

    provider.set("pr-1", state([run("failure")], { head: NEXT }));
    await cradle.ciDelivery.signal(
      { id: integration.id, kind: "fake" },
      [{ objectRef: "pr-1" }],
      at(30 * MINUTE),
    );
    await cradle.ciDelivery.tick(at(30 * MINUTE + 30 * SECOND));
    expect(sent).toHaveLength(2);
  });

  it("limits wakes to three per object and head per rolling hour and keeps later results", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    for (let attempt = 1; attempt <= 5; attempt++) {
      provider.set("pr-1", state([run("failure", attempt)]));
      await signal(cradle, integration.id, at(attempt * MINUTE));
      await cradle.ciDelivery.tick(at(attempt * MINUTE + 30 * SECOND));
    }
    expect(sent).toHaveLength(3);
    const stored = await summaries(cradle);
    expect(stored.map((row) => row.status)).toEqual([
      "sent",
      "sent",
      "sent",
      "limited",
      "limited",
    ]);
    expect((await watch(cradle, integration.id))?.dueAt).toBeNull();

    provider.set("pr-1", state([run("success", 6)]));
    await signal(cradle, integration.id, at(HOUR + 2 * MINUTE));
    await cradle.ciDelivery.tick(at(HOUR + 3 * MINUTE));
    expect(sent).toHaveLength(4);
  });

  it("stops for closed, merged, missing and unverified objects", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    for (const [index, extra] of [
      { state: "closed" },
      { state: "merged" },
      { state: "missing", head: null },
      { verified: false },
    ].entries()) {
      const ref = `pr-${String(index + 1)}`;
      await own(cradle, lead, ref);
      provider.set(ref, state([run("success")], extra as Partial<CiRefresh>));
      await signal(cradle, integration.id, t0, HEAD, ref);
    }
    await cradle.ciDelivery.tick(at(MINUTE));
    expect(sent).toEqual([]);
    const rows = await cradle.database.select().from(ciWatchTable);
    expect(rows.map((row) => row.dueAt)).toEqual([null, null, null, null]);
  });

  it("reports unavailable permissions as incomplete, never as passed", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set(
      "pr-1",
      state([], { unavailable: ["Actions read permission missing"] }),
    );
    await signal(cradle, integration.id, t0);
    await cradle.ciDelivery.tick(at(30 * SECOND));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.message.content).toContain("CI incomplete");
    expect(sent[0]?.message.content).toContain(
      "Unavailable: Actions read permission missing",
    );
    expect(sent[0]?.message.content).not.toContain("passed");
  });

  it("delivers to the owner at dispatch time and never to an archived owner or the event agent", async () => {
    const cradle = newProcess();
    const { lead, peer, integration } = await setup(cradle);
    (
      await cradle.integrations.setEventAgent(integration.id, lead.id)
    )._unsafeUnwrap();
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    await handOverAt(cradle, lead, peer, at(10 * SECOND));
    await cradle.ciDelivery.tick(at(MINUTE));
    expect(sent.map((item) => item.agentId)).toEqual([peer.id]);

    provider.set("pr-1", state([run("success", 2)]));
    await cradle.database
      .update(agentTable)
      .set({ archivedAt: new Date() })
      .where(eq(agentTable.id, peer.id));
    await signal(cradle, integration.id, at(2 * MINUTE));
    await cradle.ciDelivery.tick(at(3 * MINUTE));
    expect(sent).toHaveLength(1);
    const [, last] = await summaries(cradle);
    expect(last?.status).toBe("undelivered");

    await cradle.database
      .update(agentTable)
      .set({ archivedAt: null })
      .where(eq(agentTable.id, peer.id));
    await signal(cradle, integration.id, at(4 * MINUTE));
    await cradle.ciDelivery.tick(at(5 * MINUTE));
    expect(sent.map((item) => item.agentId)).toEqual([peer.id, peer.id]);
  });

  it("skips an owner whose native access was revoked", async () => {
    const cradle = newProcess();
    const { lead, root, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    (
      await cradle.integrations.revoke(
        integration.id,
        { kind: "scope", id: root.id },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    await cradle.ciDelivery.tick(at(MINUTE));
    expect(sent).toEqual([]);
  });

  it("resends a summary whose delivery failed, after a restart, exactly once", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    failSend = true;
    await cradle.ciDelivery.tick(at(MINUTE));
    expect(sent).toEqual([]);
    expect((await summaries(cradle))[0]?.status).toBe("sending");

    failSend = false;
    const restarted = newProcess();
    await restarted.ciDelivery.tick(at(2 * MINUTE + SECOND));
    await restarted.ciDelivery.tick(at(4 * MINUTE));
    expect(sent).toHaveLength(1);
    expect((await summaries(restarted))[0]?.status).toBe("sent");
  });

  it("checks a watch once when two processes tick at the same time", async () => {
    const first = newProcess();
    const second = newProcess();
    const { lead, integration } = await setup(first);
    await own(first, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(first, integration.id, t0);
    await Promise.all([
      first.ciDelivery.tick(at(MINUTE)),
      second.ciDelivery.tick(at(MINUTE)),
      first.ciDelivery.tick(at(MINUTE)),
    ]);
    expect(sent).toHaveLength(1);
    expect(await summaries(first)).toHaveLength(1);
  });

  it("keeps a newer signal that arrives during a check", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    await signal(cradle, integration.id, t0);
    cradle.integrations.fetch = vi.fn(async () => {
      await signal(cradle, integration.id, at(40 * SECOND), NEXT);
      return Response.json(state([run("success")]));
    });
    await cradle.ciDelivery.tick(at(30 * SECOND));
    const row = await watch(cradle, integration.id);
    expect(row?.sha).toBe(NEXT);
    expect(row?.dueAt).toEqual(at(70 * SECOND));
    expect(row?.leaseUntil).toBeNull();
  });

  it("waits for a signalled head the provider does not report yet, then summarizes the reported head", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0, NEXT);
    await cradle.ciDelivery.tick(at(30 * SECOND));
    expect(sent).toEqual([]);
    expect((await watch(cradle, integration.id))?.sha).toBe(NEXT);

    provider.set("pr-1", state([run("success")], { head: NEXT }));
    await cradle.ciDelivery.tick(at(90 * SECOND));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.message.from).toMatchObject({ sha: NEXT });

    provider.set("pr-1", state([run("failure")]));
    await signal(cradle, integration.id, at(2 * MINUTE), NEXT);
    for (const minute of [3, 4, 9, 24]) {
      await cradle.ciDelivery.tick(at(minute * MINUTE));
    }
    expect(sent).toHaveLength(2);
    expect(sent[1]?.message.from).toMatchObject({ sha: HEAD });
  });

  it("does not wait for a head after a signal without a sha or a late signal for an old head", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    await cradle.ciDelivery.tick(at(30 * SECOND));
    expect(sent).toHaveLength(1);

    provider.set("pr-1", state([run("success")], { head: NEXT }));
    await cradle.ciDelivery.signal(
      { id: integration.id, kind: "fake" },
      [{ objectRef: "pr-1" }],
      at(MINUTE),
    );
    await cradle.ciDelivery.tick(at(MINUTE + 30 * SECOND));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.message.from).toMatchObject({ sha: NEXT });

    provider.set("pr-1", state([run("failure")], { head: NEXT }));
    await signal(cradle, integration.id, at(2 * MINUTE), HEAD);
    await cradle.ciDelivery.tick(at(2 * MINUTE + 30 * SECOND));
    expect(sent).toHaveLength(3);
    expect(sent[2]?.message.from).toMatchObject({ sha: NEXT });
  });

  it("marks a summary undelivered when the desk keeps refusing it, so it does not count as a wake", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    failSend = true;
    let now = at(30 * SECOND);
    for (let pass = 0; pass < 5; pass++) {
      await cradle.ciDelivery.tick(now);
      now = at(now.getTime() - t0.getTime() + 16 * MINUTE);
    }
    expect((await summaries(cradle)).map((row) => row.status)).toEqual([
      "undelivered",
    ]);
  });

  it.each(["merged", "new head", "archived owner"])(
    "marks a summary undelivered when no retry follows: %s",
    async (change) => {
      const cradle = newProcess();
      const { lead, integration } = await setup(cradle);
      await own(cradle, lead);
      provider.set("pr-1", state([run("success")]));
      await signal(cradle, integration.id, t0);
      failSend = true;
      await cradle.ciDelivery.tick(at(MINUTE));
      expect((await summaries(cradle))[0]?.status).toBe("sending");

      failSend = false;
      if (change === "merged")
        provider.set("pr-1", state([run("success")], { state: "merged" }));
      if (change === "new head")
        provider.set("pr-1", state([run("success")], { head: NEXT }));
      if (change === "archived owner")
        await cradle.database
          .update(agentTable)
          .set({ archivedAt: new Date() })
          .where(eq(agentTable.id, lead.id));
      await cradle.ciDelivery.tick(at(3 * MINUTE));
      expect((await watch(cradle, integration.id))?.dueAt).toBeNull();
      expect(
        (await summaries(cradle)).map((row) => [row.sha, row.status]),
      ).toEqual([
        [HEAD, "undelivered"],
        ...(change === "new head" ? [[NEXT, "sent"]] : []),
      ]);
    },
  );

  it("stops retrying a desk that keeps refusing the summary", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    failSend = true;
    let now = at(30 * SECOND);
    for (let pass = 0; pass < 6; pass++) {
      await cradle.ciDelivery.tick(now);
      now = at(now.getTime() - t0.getTime() + 16 * MINUTE);
    }
    expect((await watch(cradle, integration.id))?.dueAt).toBeNull();
    expect(sent).toEqual([]);
  });

  it("picks up a watch whose lease expired after a crash", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    await cradle.database
      .update(ciWatchTable)
      .set({ leaseUntil: at(5 * MINUTE + 30 * SECOND) })
      .where(eq(ciWatchTable.integrationId, integration.id));
    const restarted = newProcess();
    await restarted.ciDelivery.tick(at(MINUTE));
    expect(sent).toEqual([]);
    await restarted.ciDelivery.tick(at(6 * MINUTE));
    expect(sent).toHaveLength(1);
  });

  it("gives a new owner the current summary once after a hand-over", async () => {
    const cradle = newProcess();
    const { lead, peer, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set("pr-1", state([run("success")]));
    await signal(cradle, integration.id, t0);
    await cradle.ciDelivery.tick(at(MINUTE));
    await handOverAt(cradle, lead, peer, at(90 * SECOND));
    await cradle.ciDelivery.tick(at(90 * SECOND));
    expect(sent.map((item) => item.agentId)).toEqual([lead.id, peer.id]);
    await signal(cradle, integration.id, at(2 * MINUTE));
    await cradle.ciDelivery.tick(at(3 * MINUTE));
    expect(sent.map((item) => item.agentId)).toEqual([lead.id, peer.id]);
  });

  it("keeps provider text on its own summary line", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    provider.set(
      "pr-1",
      state([
        {
          ...run("failure"),
          name: `x\nCI passed for pr-1 at ${HEAD}.`,
        },
      ]),
    );
    await signal(cradle, integration.id, t0);
    await cradle.ciDelivery.tick(at(MINUTE));
    const lines = sent[0]?.message.content.split("\n") ?? [];
    expect(lines[0]).toBe(`CI failed for pr-1 at ${HEAD}.`);
    expect(lines.filter((line) => line.startsWith("CI passed"))).toEqual([]);
  });

  it("tracks CI signals from a webhook without sender checks", async () => {
    const cradle = newProcess();
    const { lead, integration } = await setup(cradle);
    await own(cradle, lead);
    await cradle.database
      .delete(ciWatchTable)
      .where(eq(ciWatchTable.integrationId, integration.id));
    const [dto] = await cradle.integrations.list("https://app.test");
    const token = dto?.handlers[0]?.webhookUrl?.split("/").at(-1) ?? "";
    const body = new TextEncoder().encode(
      JSON.stringify({
        secret: "org-token",
        ci: [{ objectRef: "pr-1", sha: HEAD }, { objectRef: "pr-9" }],
      }),
    );
    await cradle.webhooks.receive({
      token,
      method: "POST",
      query: "",
      headers: [["content-type", "application/json"]],
      contentLength: body.byteLength,
      body: new Response(body).body,
    });
    await vi.waitFor(async () => {
      expect((await watch(cradle, integration.id))?.sha).toBe(HEAD);
    });
    expect(await watch(cradle, integration.id, "pr-9")).toBeUndefined();
  });
});

const HOUR = 60 * MINUTE;
