import { call } from "@orpc/server";
import { asValue } from "awilix";
import { ok } from "neverthrow";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { webhookProposalsRouter as router } from "@/server/endpoints/webhookProposals.router";
import type { DeskService } from "@/server/services/DeskService";
import { useTestDependencies } from "@/server/testUtils";

describe("webhook proposals router", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(async () => {
    await nukeAppState();
    getContainer().register({
      desks: asValue({
        send: () => Promise.resolve(ok({ submissionId: 1 })),
        queued: () => Promise.resolve(ok([])),
        applySettings: () => Promise.resolve(),
      } as unknown as DeskService),
    });
  });

  const context = (isSignedIn = true) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    isSignedIn
                      ? {
                          user: { id: "user-1", name: "Ann", email: "a@x.y" },
                          session: { id: "session-1" },
                        }
                      : null,
                  ),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  async function propose() {
    const { agents, webhookProposals } = getContainer().cradle;
    const agent = (
      await agents.create({ name: "Dev", role: "", instructions: "" })
    )._unsafeUnwrap();
    return (
      await webhookProposals.proposeNew(agent.id, {
        name: "deploys",
        purpose: "Deployments",
        targetIds: [agent.id],
        handler: "function handle() { return { messages: [] }; }",
        allowedHosts: [],
        maxBodyBytes: 1024,
        maxRequestsPerHour: 60,
        secrets: [],
        signingKey: true,
      })
    )._unsafeUnwrap();
  }

  const settings = ({ config }: Awaited<ReturnType<typeof propose>>) => ({
    name: config.name,
    targetIds: config.targetIds,
    handler: config.handler,
    allowedHosts: config.allowedHosts,
    webhook: {
      purpose: config.purpose,
      maxBodyBytes: config.maxBodyBytes,
      maxRequestsPerHour: config.maxRequestsPerHour,
      signingSecret: { type: "private" as const, value: "signing-value" },
    },
    secretKeys: [],
  });

  it("lists, reviews and activates a proposal without returning its key", async () => {
    const row = await propose();
    const ref = { webhookId: row.id };
    expect(await call(router.list, undefined, context())).toMatchObject({
      webhooks: [{ webhookId: row.id, name: "deploys", state: "proposed" }],
    });
    expect(await call(router.review, ref, context())).toMatchObject({
      webhookName: null,
      proposal: { status: "pending" },
      approved: null,
    });
    const activated = await call(
      router.activate,
      { ...settings(row), proposalId: row.id, revision: 1 },
      context(),
    );
    expect(activated).toMatchObject({ id: row.id, owner: null });
    const reviewed = await call(router.review, ref, context());
    expect(reviewed).toMatchObject({
      webhookName: "deploys",
      approved: { decidedBy: "Ann" },
    });
    expect(JSON.stringify([activated, reviewed])).not.toContain(
      "signing-value",
    );
    expect(await call(router.list, undefined, context())).toEqual({
      webhooks: [],
    });
  });

  it("refuses an old revision and a decided proposal", async () => {
    const row = await propose();
    await expect(
      call(
        router.activate,
        { ...settings(row), proposalId: row.id, revision: 2 },
        context(),
      ),
    ).rejects.toMatchObject({ code: "PROPOSAL_CHANGED" });
    await call(
      router.reject,
      { proposalId: row.id, revision: 1, note: "No" },
      context(),
    );
    await expect(
      call(
        router.activate,
        { ...settings(row), proposalId: row.id, revision: 1 },
        context(),
      ),
    ).rejects.toMatchObject({ code: "PROPOSAL_DECIDED" });
  });

  it("requires a signed-in person", async () => {
    const row = await propose();
    await expect(
      call(router.list, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(
        router.activate,
        { ...settings(row), proposalId: row.id, revision: 1 },
        context(false),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
