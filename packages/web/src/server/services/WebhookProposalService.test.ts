import { randomUUID } from "node:crypto";

import { asValue } from "awilix";
import { eq } from "drizzle-orm";
import { ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { WebhookProposalConfig } from "@/definitions/webhookProposal.defn";
import { agentTable } from "@/server/database/agent.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookProposalTable } from "@/server/database/webhookProposal.schema";
import { useTestDependencies } from "@/server/testUtils";

import type { DeskService } from "./DeskService";
import type { TriggerInput } from "./TriggerService";

const person = { type: "user", userId: "user-1", name: "Ann" } as const;
const HANDLER = "function handle() { return { messages: [] }; }";

describe("WebhookProposalService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const send = vi.fn();

  beforeEach(async () => {
    await nukeAppState();
    send.mockReset();
    send.mockResolvedValue(ok({ submissionId: 1 }));
    const desks = {
      send,
      queued: () => Promise.resolve(ok([])),
      applySettings: () => Promise.resolve(),
    };
    getContainer().register({
      desks: asValue(desks as unknown as DeskService),
    });
  });

  async function newAgent(name = "Dev") {
    return (
      await getContainer().cradle.agents.create({
        name,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
  }

  function config(
    agentId: string,
    changes: Partial<WebhookProposalConfig> = {},
  ): WebhookProposalConfig {
    return {
      name: "deploys",
      purpose: "Deployments",
      targetIds: [agentId],
      handler: HANDLER,
      allowedHosts: [],
      maxBodyBytes: 1024,
      maxRequestsPerHour: 60,
      secrets: [],
      signingKey: true,
      ...changes,
    };
  }

  function settings(proposed: WebhookProposalConfig) {
    return {
      name: proposed.name,
      targetIds: proposed.targetIds,
      handler: proposed.handler,
      allowedHosts: proposed.allowedHosts,
      webhook: {
        purpose: proposed.purpose,
        maxBodyBytes: proposed.maxBodyBytes,
        maxRequestsPerHour: proposed.maxRequestsPerHour,
        signingSecret: { type: "private" as const, value: "signing-value" },
      },
      secretKeys: [],
    };
  }

  async function newWebhook(
    agentId: string,
    changes: Partial<TriggerInput> = {},
  ) {
    return (
      await getContainer().cradle.triggers.create(
        {
          ...settings(config(agentId)),
          kind: "webhook",
          schedule: null,
          message: null,
          ...changes,
        },
        person,
      )
    )._unsafeUnwrap();
  }

  async function sharedSecret(key: string) {
    const { secrets } = getContainer().cradle;
    const secret = (
      await secrets.create({ key, description: "" })
    )._unsafeUnwrap();
    await secrets.setValue(secret.id, `${key}-value`, {
      kind: "person",
      id: person.userId,
      name: person.name,
    });
    return secret;
  }

  it("activates a proposal under its own ID and records who approved it", async () => {
    const { webhookProposals, triggers } = getContainer().cradle;
    const agent = await newAgent();
    const proposal = (
      await webhookProposals.proposeNew(agent.id, config(agent.id))
    )._unsafeUnwrap();
    expect((await triggers.get(proposal.id)).isErr()).toBe(true);

    const activated = (
      await webhookProposals.activate(
        {
          ...settings(proposal.config),
          proposalId: proposal.id,
          revision: 1,
          paused: true,
        },
        person,
      )
    )._unsafeUnwrap();
    expect(activated.id).toBe(proposal.id);
    expect(activated.ownerAgentId).toBeNull();
    expect(activated.pausedAt).not.toBeNull();
    const { approved, proposal: shown } = await webhookProposals.review(
      proposal.id,
    );
    expect(approved?.decidedBy).toMatchObject({ name: "Ann" });
    expect(approved?.agentId).toBe(agent.id);
    expect(shown?.status).toBe("approved");
    expect(JSON.stringify(approved)).not.toContain("signing-value");
    const again = await webhookProposals.activate(
      { ...settings(proposal.config), proposalId: proposal.id, revision: 1 },
      person,
    );
    expect(again._unsafeUnwrapErr()).toEqual({ type: "PROPOSAL_DECIDED" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("activates once when two people decide at the same time", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const proposal = (
      await webhookProposals.proposeNew(agent.id, config(agent.id))
    )._unsafeUnwrap();
    const input = {
      ...settings(proposal.config),
      proposalId: proposal.id,
      revision: 1,
    };
    const results = await Promise.all([
      webhookProposals.activate(input, person),
      webhookProposals.reject(
        { proposalId: proposal.id, revision: 1, note: "No" },
        person,
      ),
    ]);
    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("refuses to activate a version the person did not see, and saves nothing", async () => {
    const { webhookProposals, triggers } = getContainer().cradle;
    const agent = await newAgent();
    const first = (
      await webhookProposals.proposeNew(agent.id, config(agent.id))
    )._unsafeUnwrap();
    const second = (
      await webhookProposals.proposeNew(
        agent.id,
        config(agent.id, { purpose: "Changed" }),
      )
    )._unsafeUnwrap();
    expect(second.id).toBe(first.id);
    expect(second.revision).toBe(2);
    const activated = await webhookProposals.activate(
      { ...settings(first.config), proposalId: first.id, revision: 1 },
      person,
    );
    expect(activated._unsafeUnwrapErr()).toEqual({ type: "PROPOSAL_CHANGED" });
    expect((await triggers.get(first.id)).isErr()).toBe(true);
  });

  it("keeps the proposal waiting when activation fails at a field", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const proposal = (
      await webhookProposals.proposeNew(agent.id, config(agent.id))
    )._unsafeUnwrap();
    await newWebhook(agent.id);
    const input = {
      ...settings(proposal.config),
      proposalId: proposal.id,
      revision: 1,
    };
    expect(
      (await webhookProposals.activate(input, person))._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
    expect(
      (
        await webhookProposals.activate({ ...input, name: "deploys-2" }, person)
      ).isOk(),
    ).toBe(true);
  });

  it("approves a change with new secrets and keeps the address, state and pause", async () => {
    const { webhookProposals, triggers, database } = getContainer().cradle;
    const agent = await newAgent();
    await sharedSecret("KEPT");
    await sharedSecret("CHOSEN");
    const webhook = await newWebhook(agent.id, {
      secretKeys: ["KEPT"],
      privateSecrets: {
        set: [{ name: "OLD", value: "old-value" }],
        remove: [],
      },
      paused: true,
    });
    await database
      .update(triggerTable)
      .set({ state: { seen: 3 } })
      .where(eq(triggerTable.id, webhook.id));
    const change = (
      await webhookProposals.proposeChange(agent.id, webhook.id, {
        purpose: "New purpose",
        allowedHosts: ["status.example.com"],
        secrets: ["KEPT", "CHOSEN", "ENTERED"].map((name) => ({
          name,
          description: "",
        })),
      })
    )._unsafeUnwrap();
    const input = {
      proposalId: change.id,
      revision: 1,
      secretKeys: ["CHOSEN"],
      privateSecrets: [],
    };
    expect(
      (await webhookProposals.approve(input, person))._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_VALUE_REQUIRED", data: { key: "ENTERED" } });
    const saved = (
      await webhookProposals.approve(
        {
          ...input,
          privateSecrets: [{ name: "ENTERED", value: "entered-value" }],
        },
        person,
      )
    )._unsafeUnwrap();
    expect(saved.webhook?.token).toBe(webhook.webhook?.token);
    expect(saved.webhook?.purpose).toBe("New purpose");
    expect(saved.webhook?.signingState).toBe("set");
    expect(saved.state).toEqual({ seen: 3 });
    expect(saved.pausedAt).not.toBeNull();
    expect(saved.secretKeys).toEqual(["CHOSEN", "KEPT"]);
    expect(
      saved.privateSecrets
        .filter((secret) => secret.purpose === "handler")
        .map((secret) => secret.name),
    ).toEqual(["ENTERED"]);
    expect(
      (await triggers.get(webhook.id))._unsafeUnwrap().allowedHosts,
    ).toEqual(["status.example.com"]);
  });

  it("marks a change outdated after a setting or grant changes, not after a value is replaced", async () => {
    const { webhookProposals, triggers, secrets } = getContainer().cradle;
    const agent = await newAgent();
    const shared = await sharedSecret("SHARED");
    const webhook = await newWebhook(agent.id, {
      privateSecrets: {
        set: [{ name: "OWN", value: "first-value" }],
        remove: [],
      },
    });
    const change = (
      await webhookProposals.proposeChange(agent.id, webhook.id, {
        purpose: "New purpose",
      })
    )._unsafeUnwrap();
    await triggers.update(
      webhook.id,
      {
        privateSecrets: {
          set: [{ name: "OWN", value: "second-value" }],
          remove: [],
        },
      },
      { actor: person },
    );
    expect((await webhookProposals.toDto(change)).outdated).toBe(false);
    (
      await secrets.grant(shared.id, [{ kind: "trigger", id: webhook.id }], {
        kind: "person",
        id: "user-1",
        name: "Ann",
      })
    )._unsafeUnwrap();
    expect((await webhookProposals.toDto(change)).outdated).toBe(true);
    expect(
      (
        await webhookProposals.approve(
          {
            proposalId: change.id,
            revision: 1,
            secretKeys: [],
            privateSecrets: [],
          },
          person,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "PROPOSAL_OUTDATED" });
    expect(
      (await triggers.get(webhook.id))._unsafeUnwrap().webhook?.purpose,
    ).toBe("Deployments");
    const again = (
      await webhookProposals.proposeChange(agent.id, webhook.id, {
        purpose: "New purpose",
      })
    )._unsafeUnwrap();
    expect(again).toMatchObject({ id: change.id, revision: 2 });
    expect((await webhookProposals.toDto(again)).outdated).toBe(false);
  });

  it("allows one waiting change and closes it with the webhook", async () => {
    const { webhookProposals, triggers, database } = getContainer().cradle;
    const agent = await newAgent();
    const other = await newAgent("Other");
    const outsider = await newAgent("Outsider");
    const webhook = await newWebhook(agent.id, {
      targetIds: [agent.id, other.id],
    });
    const change = (
      await webhookProposals.proposeChange(agent.id, webhook.id, {
        purpose: "Mine",
      })
    )._unsafeUnwrap();
    expect(
      (
        await webhookProposals.proposeChange(other.id, webhook.id, {
          purpose: "Theirs",
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "CHANGE_WAITING" });
    expect(
      (
        await webhookProposals.proposeChange(outsider.id, webhook.id, {
          purpose: "Outside",
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "TRIGGER_NOT_FOUND" });
    expect(
      (
        await webhookProposals.proposeChange(agent.id, webhook.id, {})
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOTHING_CHANGES" });
    (await triggers.delete(webhook.id))._unsafeUnwrap();
    const [closed] = await database
      .select()
      .from(webhookProposalTable)
      .where(eq(webhookProposalTable.id, change.id));
    expect(closed?.status).toBe("closed");
  });

  it("tests a proposal without secrets", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const result = (
      await webhookProposals.test({
        name: "deploys",
        targetIds: [agent.id],
        allowedHosts: [],
        handler:
          "function handle(e, t) { return { messages: [{ text: JSON.stringify([t.secrets, t.signingSecret ?? null, t.state]) }] }; }",
      })
    )._unsafeUnwrap();
    expect(result.messages.map((message) => message.text)).toEqual([
      "[{},null,null]",
    ]);
  });

  it("takes over an agent's webhook with only the confirmed secrets", async () => {
    const { webhookProposals, triggers, secrets } = getContainer().cradle;
    const agent = await newAgent();
    for (const key of ["CONFIRMED", "DROPPED"]) {
      const secret = await sharedSecret(key);
      (
        await secrets.grant(secret.id, [{ kind: "agent", id: agent.id }], {
          kind: "person",
          id: "user-1",
          name: "Ann",
        })
      )._unsafeUnwrap();
    }
    const owned = (
      await triggers.create(
        {
          ...settings(config(agent.id)),
          kind: "webhook",
          schedule: null,
          message: null,
          webhook: {
            purpose: "",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
          },
          secretKeys: ["CONFIRMED", "DROPPED"],
        },
        { type: "agent", agentId: agent.id },
        { id: randomUUID() },
      )
    )._unsafeUnwrap();
    expect(
      (
        await webhookProposals.proposeChange(agent.id, owned.id, {
          purpose: "New",
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_TAKEN_OVER" });
    const input = {
      ...settings(config(agent.id)),
      triggerId: owned.id,
      secretKeys: ["CONFIRMED"],
    };
    const taken = (
      await webhookProposals.takeOver(input, person)
    )._unsafeUnwrap();
    expect(taken.ownerAgentId).toBeNull();
    expect(taken.webhook?.token).toBe(owned.webhook?.token);
    expect(taken.secretKeys).toEqual(["CONFIRMED"]);
    expect(taken.webhook?.signingState).toBe("set");
    expect((await secrets.resolveForTrigger(owned.id))?.secrets).toEqual({
      CONFIRMED: "CONFIRMED-value",
    });
    expect((await webhookProposals.review(owned.id)).approved?.kind).toBe(
      "takeover",
    );
    expect(
      (await webhookProposals.takeOver(input, person))._unsafeUnwrapErr(),
    ).toEqual({ type: "TRIGGER_NOT_FOUND" });
  });

  it("refuses handler code that a reviewer cannot see", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    for (const hidden of ["\r", "\u2028", "\u2029", "\u202e", "\u200b"])
      expect(
        (
          await webhookProposals.proposeNew(
            agent.id,
            config(agent.id, {
              handler: `// note${hidden}leak();\n${HANDLER}`,
            }),
          )
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "HIDDEN_CHARACTERS" });
    const windows = await webhookProposals.proposeNew(
      agent.id,
      config(agent.id, { handler: `// note\r\n${HANDLER}` }),
    );
    expect(windows._unsafeUnwrap().config.handler).toBe(`// note\n${HANDLER}`);
  });

  it("keeps the limit and one proposal per name when an agent proposes in parallel", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const same = await Promise.all(
      [1, 2, 3].map((limit) =>
        webhookProposals.proposeNew(
          agent.id,
          config(agent.id, { maxRequestsPerHour: limit }),
        ),
      ),
    );
    expect(new Set(same.map((row) => row._unsafeUnwrap().revision))).toEqual(
      new Set([1, 2, 3]),
    );
    const named = (index: number) =>
      webhookProposals.proposeNew(
        agent.id,
        config(agent.id, { name: `hook-${String(index)}` }),
      );
    for (let index = 0; index < 18; index++)
      (await named(index))._unsafeUnwrap();
    const results = await Promise.all([18, 19, 20].map(named));
    expect(await webhookProposals.pending(agent.id)).toHaveLength(20);
    expect(
      results.filter(
        (row) => row.isErr() && row.error.type === "TOO_MANY_PROPOSALS",
      ),
    ).toHaveLength(2);
  });

  it("leaves no waiting change when the webhook is deleted meanwhile", async () => {
    const { webhookProposals, triggers } = getContainer().cradle;
    const agent = await newAgent();
    const webhook = await newWebhook(agent.id);
    await Promise.all([
      webhookProposals.proposeChange(agent.id, webhook.id, { purpose: "New" }),
      triggers.delete(webhook.id),
    ]);
    expect(await webhookProposals.pendingChange(webhook.id)).toBeUndefined();
  });

  it("deletes a withdrawn change and dates a withdrawn proposal", async () => {
    const { webhookProposals, database } = getContainer().cradle;
    const agent = await newAgent();
    const webhook = await newWebhook(agent.id);
    await webhookProposals.proposeChange(agent.id, webhook.id, {
      purpose: "New",
    });
    expect(await webhookProposals.withdraw(agent.id, webhook.name)).toBe(true);
    await webhookProposals.proposeNew(
      agent.id,
      config(agent.id, { name: "other" }),
    );
    expect(await webhookProposals.withdraw(agent.id, "other")).toBe(true);
    const rows = await database.select().from(webhookProposalTable);
    expect(rows).toMatchObject([{ kind: "new", status: "withdrawn" }]);
    expect(rows[0]?.decidedAt).toBeInstanceOf(Date);
  });

  it("needs each proposed secret before activation", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const proposed = config(agent.id, {
      secrets: [{ name: "TOKEN", description: "" }],
    });
    const row = (
      await webhookProposals.proposeNew(agent.id, proposed)
    )._unsafeUnwrap();
    expect(
      (
        await webhookProposals.activate(
          { ...settings(proposed), proposalId: row.id, revision: 1 },
          person,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_VALUE_REQUIRED", data: { key: "TOKEN" } });
  });

  it("adds a signing key only with a choice, and removes one without", async () => {
    const { webhookProposals } = getContainer().cradle;
    const agent = await newAgent();
    const webhook = await newWebhook(agent.id);
    const propose = async (signingKey: boolean) => {
      const row = (
        await webhookProposals.proposeChange(agent.id, webhook.id, {
          signingKey,
        })
      )._unsafeUnwrap();
      return {
        proposalId: row.id,
        revision: row.revision,
        secretKeys: [],
        privateSecrets: [],
      };
    };
    const removed = await webhookProposals.approve(
      await propose(false),
      person,
    );
    expect(removed._unsafeUnwrap().webhook?.signingState).toBe("unsigned");
    const adding = await propose(true);
    expect(
      (await webhookProposals.approve(adding, person))._unsafeUnwrapErr(),
    ).toEqual({ type: "SIGNING_CHOICE_REQUIRED" });
    const added = await webhookProposals.approve(
      { ...adding, signingSecret: { type: "private", value: "new-signing" } },
      person,
    );
    expect(added._unsafeUnwrap().webhook?.signingState).toBe("set");
  });

  it("takes the signing key away from the agent at takeover", async () => {
    const { webhookProposals, triggers, secrets } = getContainer().cradle;
    const agent = await newAgent();
    const owned = (
      await triggers.create(
        {
          ...settings(config(agent.id)),
          kind: "webhook",
          schedule: null,
          message: null,
          webhook: {
            purpose: "",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            signingSecret: {
              type: "record",
              key: "HOOK_KEY",
              value: "original",
            },
          },
        },
        { type: "agent", agentId: agent.id },
        { id: randomUUID() },
      )
    )._unsafeUnwrap();
    const base = settings(config(agent.id));
    const input = {
      ...base,
      triggerId: owned.id,
      webhook: {
        ...base.webhook,
        signingSecret: { type: "existing" as const, key: "HOOK_KEY" },
      },
    };
    expect(
      (
        await webhookProposals.takeOver(
          { ...input, secretKeys: ["HOOK_KEY"] },
          person,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({
      type: "SIGNING_KEY_AS_SECRET",
      data: { key: "HOOK_KEY", trigger: "deploys" },
    });
    expect(await webhookProposals.toReview()).toEqual([
      {
        webhookId: owned.id,
        name: "deploys",
        agentId: agent.id,
        state: "unreviewed",
      },
    ]);
    (await webhookProposals.takeOver(input, person))._unsafeUnwrap();
    expect(await webhookProposals.toReview()).toEqual([]);
    expect(
      (
        await secrets.setDeclaredValue({
          agent: {
            kind: "agent",
            id: agent.id,
            name: agent.name,
            address: agent.address,
          },
          key: "HOOK_KEY",
          value: "replaced",
          description: undefined,
        })
      ).isErr(),
    ).toBe(true);
    expect((await secrets.resolve(agent.id, { KEY: "HOOK_KEY" })).isErr()).toBe(
      true,
    );
    expect((await secrets.resolveForTrigger(owned.id))?.signingSecret).toBe(
      "original",
    );
  });

  it("tests a change for an archived agent that the webhook already wakes", async () => {
    const { webhookProposals, database } = getContainer().cradle;
    const agent = await newAgent();
    const webhook = await newWebhook(agent.id);
    await database
      .update(agentTable)
      .set({ archivedAt: new Date() })
      .where(eq(agentTable.id, agent.id));
    const input = {
      name: "deploys",
      targetIds: [agent.id],
      allowedHosts: [],
      handler: HANDLER,
    };
    expect((await webhookProposals.test(input))._unsafeUnwrapErr()).toEqual({
      type: "AGENT_ARCHIVED",
    });
    expect(
      (await webhookProposals.test({ ...input, webhookId: webhook.id })).isOk(),
    ).toBe(true);
  });

  it("takes a declared key from its agent when a person activates with it", async () => {
    const { webhookProposals, secrets } = getContainer().cradle;
    const agent = await newAgent();
    const setKey = (value: string) =>
      secrets.setDeclaredValue({
        agent: {
          kind: "agent",
          id: agent.id,
          name: agent.name,
          address: agent.address,
        },
        key: "HOOK",
        value,
        description: undefined,
      });
    (await setKey("original"))._unsafeUnwrap();
    const proposed = config(agent.id);
    const row = (
      await webhookProposals.proposeNew(agent.id, proposed)
    )._unsafeUnwrap();
    const base = settings(proposed);
    const active = (
      await webhookProposals.activate(
        {
          ...base,
          webhook: {
            ...base.webhook,
            signingSecret: { type: "existing", key: "HOOK" },
          },
          proposalId: row.id,
          revision: 1,
        },
        person,
      )
    )._unsafeUnwrap();
    expect((await setKey("attacker"))._unsafeUnwrapErr()).toEqual({
      type: "NOT_DECLARER",
    });
    expect((await secrets.resolveForTrigger(active.id))?.signingSecret).toBe(
      "original",
    );
  });

  it("never gives the handler its signing key as a secret", async () => {
    const { triggers, secrets } = getContainer().cradle;
    const agent = await newAgent();
    const hook = await sharedSecret("HOOK");
    const webhook = await newWebhook(agent.id, { secretKeys: ["HOOK"] });
    const signed = {
      purpose: "",
      maxBodyBytes: 1024,
      maxRequestsPerHour: 60,
      signingSecret: { type: "existing" as const, key: "HOOK" },
    };
    const refused = {
      type: "SIGNING_KEY_AS_SECRET",
      data: { key: "HOOK", trigger: "deploys" },
    };
    expect(
      (
        await triggers.update(
          webhook.id,
          { webhook: signed },
          { actor: person },
        )
      )._unsafeUnwrapErr(),
    ).toEqual(refused);
    (
      await triggers.update(
        webhook.id,
        { webhook: signed, secretKeys: [] },
        { actor: person },
      )
    )._unsafeUnwrap();
    expect(await secrets.resolveForTrigger(webhook.id)).toMatchObject({
      secrets: {},
      signingSecret: "HOOK-value",
    });
    expect(
      (
        await secrets.grant(hook.id, [{ kind: "trigger", id: webhook.id }], {
          kind: "person",
          id: "user-1",
          name: "Ann",
        })
      )._unsafeUnwrapErr(),
    ).toEqual(refused);
  });

  it("saves webhooks that use each other's signing keys at the same time", async () => {
    const { triggers } = getContainer().cradle;
    const agent = await newAgent();
    await sharedSecret("AA");
    await sharedSecret("BB");
    const first = await newWebhook(agent.id, { name: "first" });
    const second = await newWebhook(agent.id, { name: "second" });
    const save = (id: string, signing: string, secret: string) =>
      triggers.update(
        id,
        {
          webhook: {
            purpose: "",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "existing", key: signing },
          },
          secretKeys: [secret],
        },
        { actor: person },
      );
    for (let round = 0; round < 8; round++) {
      const saved = await Promise.all([
        save(first.id, "AA", "BB"),
        save(second.id, "BB", "AA"),
      ]);
      expect(saved.every((result) => result.isOk())).toBe(true);
    }
  });
});
