import { asc, eq, isNotNull } from "drizzle-orm";
import { err } from "neverthrow";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  GMAIL_LABEL_SCOPE,
  GMAIL_READ_SCOPE,
  GMAIL_SEND_SCOPE,
} from "@/definitions/google/google";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { sessionTable, userTable } from "@/server/database/auth.schema";
import {
  externalIdentityTable,
  gmailDeliveredTable,
  gmailEventTable,
  gmailWatchTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "@/server/database/integration.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { GoogleKeys } from "@/server/integrations/googlePush";
import {
  type FakeGmail,
  startFakeGmail,
} from "@/server/integrations/testFakeGmail";
import {
  type FakeGooglePush,
  startFakeGooglePush,
} from "@/server/integrations/testFakeGooglePush";
import {
  type FakeAccount,
  FAKE_ISSUER,
  type FakeOAuthProvider,
  startFakeOAuthProvider,
} from "@/server/integrations/testFakeOAuthProvider";
import {
  seededAgent,
  useTestDependencies,
  completeConnection,
} from "@/server/testUtils";

import { gmailPushUrl } from "./GmailInboundService";
import { runGmailTool } from "./gmailTools";

const origin = "https://app.example.test";
const kent: FakeAccount = { sub: "kent-1", email: "kent@example.test" };
const person = {
  id: "inbound-user-1",
  name: "Kent Example",
  session: "inbound-session-1",
};
const ALL = [GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE, GMAIL_LABEL_SCOPE];
const TOPIC = "projects/fake-project/topics/gmail";
const PUSHER = "gmail-push@fake-project.iam.gserviceaccount.com";

function mail(
  id: string,
  from: string,
  extra: Partial<{
    threadId: string;
    labelIds: string[];
    auth: string;
  }> = {},
) {
  return {
    id,
    threadId: extra.threadId ?? `thread-${id}`,
    labelIds: extra.labelIds ?? ["INBOX", "UNREAD"],
    headers: {
      From: from,
      To: "kent@example.test",
      Subject: `Subject ${id}`,
      Date: "Mon, 14 Dec 2026 09:00:00 +0000",
      ...(extra.auth === undefined
        ? {}
        : { "Authentication-Results": extra.auth }),
    },
    body: `Body of ${id}`,
  };
}

describe("Gmail inbound", () => {
  const { getContainer } = useTestDependencies();
  let cradle: Cradle;
  let provider: FakeOAuthProvider;
  let gmail: FakeGmail;
  let push: FakeGooglePush;

  beforeEach(async () => {
    cradle = getContainer().cradle;
    provider = startFakeOAuthProvider();
    gmail = startFakeGmail((token) => provider.accessTokens.get(token)?.email);
    push = startFakeGooglePush();
    cradle.oauth.fetch = provider.fetch;
    cradle.oauth.googleIssuer = FAKE_ISSUER;
    cradle.integrations.fetch = gmail.fetch;
    const fetch = (input: string, init?: RequestInit) =>
      push.fetch(input) ?? gmail.fetch(input, init);
    cradle.gmailInbound.fetch = fetch;
    cradle.gmailInbound.keys = new GoogleKeys(() => fetch);
    cradle.gmailInbound.batchSize = 100;
    const now = new Date();
    await cradle.database.insert(userTable).values({
      id: person.id,
      name: person.name,
      email: "kent@example.test",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await cradle.database.insert(sessionTable).values({
      id: person.session,
      userId: person.id,
      token: `${person.session}-token`,
      expiresAt: new Date(now.getTime() + 3_600_000),
      createdAt: now,
      updatedAt: now,
    });
  });

  afterEach(async () => {
    await cradle.agentSessions.close();
    await cradle.durableStorage.close();
    const { database } = cradle;
    await database
      .delete(oauthLinkStateTable)
      .where(isNotNull(oauthLinkStateTable.stateHash));
    await database
      .delete(integrationTable)
      .where(isNotNull(integrationTable.id));
    await database.delete(oauthAppTable).where(isNotNull(oauthAppTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database.delete(scopeTable).where(isNotNull(scopeTable.id));
    await database
      .delete(sessionTable)
      .where(eq(sessionTable.userId, person.id));
    await database.delete(userTable).where(eq(userTable.id, person.id));
  });

  async function googleApp(pushed = true) {
    return (
      await cradle.oauth.createApp({
        provider: "google",
        name: "Workspace",
        clientId: "synthetic-client",
        clientSecret: "synthetic-client-secret",
        scopes: ALL.join(" "),
        clientAuth: "body",
        pkce: false,
        extraParameters: [],
        identity: "userinfo",
        identityIdField: "id",
        identityLabelField: "id",
        tokensExpire: false,
        ...(pushed ? { pushTopic: TOPIC, pushServiceAccount: PUSHER } : {}),
      })
    )._unsafeUnwrap().appId;
  }

  async function link(appId: string, scopeId: string, account: FakeAccount) {
    const started = (
      await cradle.oauth.startLink(
        { appId },
        { id: person.session, userId: person.id },
        origin,
      )
    )._unsafeUnwrap();
    const { code, state } = provider.authorize(started.url, account);
    const integrationId = (
      await completeConnection(
        cradle,
        { code, state },
        { id: person.session, userId: person.id, name: person.name },
        origin,
      )
    )._unsafeUnwrap().integrationId;
    (
      await cradle.integrations.grant(
        integrationId,
        [{ kind: "scope", id: scopeId }],
        "native",
        { kind: "person", id: person.id, name: person.name },
      )
    )._unsafeUnwrap();
    return integrationId;
  }

  async function team(name = "Mail team") {
    await seededAgent(cradle);
    const scope = (
      await cradle.scopes.create(
        { name },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const lead = (
      await cradle.agents.create({
        name: `${name} lead`,
        scopeId: scope.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const worker = (
      await cradle.agents.create({
        name: `${name} worker`,
        scopeId: scope.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    return { scope, lead, worker };
  }

  async function connected() {
    const { scope, lead, worker } = await team();
    const appId = await googleApp();
    const id = await link(appId, scope.id, kent);
    (
      await cradle.integrations.setEventAgent(id, lead.id, {
        kind: "person",
        id: person.id,
        name: person.name,
      })
    )._unsafeUnwrap();
    (await cradle.gmailInbound.enable(id, person.id))._unsafeUnwrap();
    const [app] = await cradle.database
      .select()
      .from(oauthAppTable)
      .where(eq(oauthAppTable.id, appId));
    return { scope, lead, worker, appId, id, token: app?.pushToken ?? "" };
  }

  async function deliver(
    token: string,
    historyId: string,
    claims: Record<string, unknown> = {},
  ) {
    const result = await cradle.gmailInbound.receive({
      token,
      origin,
      authorization: push.token({
        aud: gmailPushUrl(origin, token),
        email: PUSHER,
        ...claims,
      }),
      body: push.body("kent@example.test", historyId),
    });
    await result.sync;
    return result.status;
  }

  async function desk(agentId: string) {
    return cradle.database
      .select()
      .from(deskMessageTable)
      .where(eq(deskMessageTable.recipientAgentId, agentId))
      .orderBy(asc(deskMessageTable.id));
  }

  async function watchRow(id: string) {
    const [row] = await cradle.database
      .select()
      .from(gmailWatchTable)
      .where(eq(gmailWatchTable.integrationId, id));
    return row;
  }

  it("lets only the account owner or an administrator set the event agent", async () => {
    const { scope, lead, worker } = await team("Routing team");
    const id = await link(await googleApp(), scope.id, kent);
    const ann = { kind: "person", id: "user-1", name: "Ann" } as const;
    const asAgent = (agent: typeof lead) =>
      ({
        kind: "agent",
        id: agent.id,
        name: agent.name,
        address: agent.address,
      }) as const;
    expect(
      (
        await cradle.integrations.setEventAgent(id, lead.id, ann)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ACCOUNT_OWNER", data: { owner: person.name } });
    expect(
      (
        await cradle.integrations.setEventAgent(id, lead.id, asAgent(worker))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    (
      await cradle.agents.setAdministrator(worker.id, true, ann)
    )._unsafeUnwrap();
    (
      await cradle.integrations.setEventAgent(id, lead.id, asAgent(worker))
    )._unsafeUnwrap();
    (await cradle.agents.archive(lead.id))._unsafeUnwrap();
    expect(
      (
        await cradle.integrations.setEventAgent(id, lead.id, asAgent(worker))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_ARCHIVED" });
    expect(
      (
        await cradle.integrations.removeObject(id, "thread-1", asAgent(lead))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
  });

  it("watches the inbox and wakes the event agent once per message", async () => {
    const { lead, id, token } = await connected();
    expect(gmail.watches).toEqual([
      {
        account: "kent@example.test",
        body: {
          topicName: TOPIC,
          labelIds: ["INBOX"],
          labelFilterBehavior: "include",
        },
      },
    ]);
    const [integration] = await cradle.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.id, id));
    expect(integration?.allowUnknownSenders).toBe(true);
    const first = gmail.receive(mail("m1", "Ann <ann@example.test>"));
    expect(await deliver(token, first)).toBe(204);
    expect(await deliver(token, first)).toBe(204);
    const rows = await desk(lead.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sender).toMatchObject({
      type: "external",
      integrationId: id,
      kind: "gmail",
      externalUser: { id: "ann@example.test", displayName: "Ann" },
      objectRef: `gmail:${id}/message/m1`,
      eventKind: "gmail_message",
    });
    expect(rows[0]?.sender).not.toHaveProperty("triggerId");
    expect(rows[0]?.text).toContain("Subject m1");
    expect((await watchRow(id))?.lastNotificationAt).not.toBeNull();
  });

  it("handles reordered pushes and skips sent mail and mail from the account", async () => {
    const { lead, token } = await connected();
    const one = gmail.receive(mail("m1", "ann@example.test"));
    gmail.receive(
      mail("m2", "kent@example.test", {
        auth: "mx.google.com; dmarc=pass (p=NONE) header.from=example.test",
      }),
    );
    gmail.receive(mail("m3", "bob@example.test", { labelIds: ["SENT"] }));
    const last = gmail.receive(mail("m4", "cid@example.test"));
    await deliver(token, last);
    await deliver(token, one);
    const rows = await desk(lead.id);
    expect(
      rows.map((row) => row.sender.type === "external" && row.sender.objectRef),
    ).toEqual([
      expect.stringContaining("/message/m1"),
      expect.stringContaining("/message/m4"),
    ]);
  });

  it("records what happened to each message without its subject", async () => {
    const { lead, id, token } = await connected();
    const passed =
      "mx.google.com; dmarc=pass (p=NONE) header.from=example.test";
    gmail.receive(mail("m1", "Ann <ann@example.test>"));
    await deliver(
      token,
      gmail.receive(mail("m2", "kent@example.test", { auth: passed })),
    );
    await cradle.integrations.setAllowUnknownSenders(id, false, person.id);
    gmail.receive(mail("m3", "bob@example.test"));
    await deliver(
      token,
      gmail.receive(mail("m4", "cid@example.test", { auth: passed })),
    );
    const rows = await cradle.database
      .select()
      .from(gmailEventTable)
      .where(eq(gmailEventTable.integrationId, id))
      .orderBy(asc(gmailEventTable.messageId));
    expect(
      rows.map((row) => [row.senderAddress, row.outcome, row.reason]),
    ).toEqual([
      ["ann@example.test", "delivered", null],
      ["kent@example.test", "ignored", "own action"],
      ["bob@example.test", "skipped", "failed sender check"],
      ["cid@example.test", "skipped", "unknown sender"],
    ]);
    expect(rows[0]).toMatchObject({ senderName: "Ann", agentId: lead.id });
    expect(JSON.stringify(rows)).not.toContain("Subject");
    await cradle.gmailInbound.renew(new Date(Date.now() + 31 * 86_400_000));
    expect(
      await cradle.database
        .select()
        .from(gmailEventTable)
        .where(eq(gmailEventTable.integrationId, id)),
    ).toEqual([]);
  });

  async function events(id: string) {
    return (
      await cradle.integrationEvents.list({
        integrationId: id,
        page: 1,
        search: "",
        outcomes: ["delivered", "failed", "ignored", "pending", "skipped"],
        sort: "time",
        direction: "asc",
      })
    )._unsafeUnwrap().events;
  }

  it("lists a delivered message from the desk after its event expired", async () => {
    const { lead, id, token } = await connected();
    await deliver(token, gmail.receive(mail("m1", "ann@example.test")));
    await cradle.database
      .delete(gmailEventTable)
      .where(eq(gmailEventTable.integrationId, id));
    expect(await events(id)).toMatchObject([
      { id: "m1", outcome: "delivered", agentIds: [lead.id] },
    ]);
  });

  it("redacts the sender after its event expired, and provider errors", async () => {
    const { id, token } = await connected();
    const value = "synthetic-sentinel";
    const from = `Ann ${value} <ann@example.test>`;
    await deliver(token, gmail.receive(mail("m1", from)));
    cradle.secrets.redactor.add("sentinel", value);
    try {
      await deliver(token, gmail.receive(mail("m2", from)));
      await cradle.database
        .delete(gmailEventTable)
        .where(eq(gmailEventTable.integrationId, id));
      const listed = await events(id);
      expect(listed.map((row) => row.id).sort()).toEqual(["m1", "m2"]);
      expect(JSON.stringify(listed)).not.toContain(value);
      const [stored] = await cradle.database
        .select()
        .from(deskMessageTable)
        .where(eq(deskMessageTable.requestId, `gmail:${id}:m2`));
      expect(JSON.stringify(stored?.sender)).not.toContain(value);
      gmail.failures.push({
        status: 400,
        body: { error: { message: `Bad ${value}` } },
      });
      await deliver(token, gmail.receive(mail("m3", "ann@example.test")));
      const error = (await watchRow(id))?.error;
      expect(error).toContain("Bad");
      expect(error).not.toContain(value);
    } finally {
      cradle.secrets.redactor.remove(value);
    }
  });

  it("tells an unknown sender from one that failed the sender check", async () => {
    const { id, token } = await connected();
    await cradle.integrations.setAllowUnknownSenders(id, false, person.id);
    gmail.receive(
      mail("m1", "cid@example.test", {
        auth: "mx.google.com; dmarc=pass (p=NONE) header.from=example.test",
      }),
    );
    await deliver(token, gmail.receive(mail("m2", "bob@example.test")));
    expect(
      (await events(id))
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map((row) => [row.id, row.reason, row.lookup]),
    ).toEqual([
      ["m1", "unknown sender", "no match"],
      ["m2", "failed sender check", null],
    ]);
    expect(
      (await cradle.people.suggestions("oauth")).map((item) => item.id),
    ).toEqual(["cid@example.test"]);
    const link = (externalUserId: string) =>
      cradle.people.linkSuggested(person.id, { kind: "oauth", externalUserId });
    expect((await link("bob@example.test"))._unsafeUnwrapErr()).toEqual({
      type: "NOT_SUGGESTED",
    });
    expect((await link("cid@example.test")).isOk()).toBe(true);
    await deliver(
      token,
      gmail.receive(
        mail("m3", "Cid@Example.test", {
          auth: "mx.google.com; dmarc=pass (p=NONE) header.from=example.test",
        }),
      ),
    );
    expect((await events(id)).find((row) => row.id === "m3")?.outcome).toBe(
      "delivered",
    );
  });

  it("neither suggests nor matches an address that was cut or redacted", async () => {
    const { id, token } = await connected();
    const auth = "mx.google.com; dmarc=pass (p=NONE) header.from=example.test";
    const domain = "@example.test";
    const cut = `${"a".repeat(200)}${domain}`;
    const value = "synthetic-sentinel";
    const hidden = `${"b".repeat(200 - domain.length - value.length)}${value}${domain}`;
    await cradle.integrations.addIdentity(person.id, {
      kind: "oauth",
      externalUserId: cut.slice(0, 200),
    });
    await cradle.integrations.setAllowUnknownSenders(id, false, person.id);
    cradle.secrets.redactor.add("sentinel", value);
    try {
      gmail.receive(mail("m1", cut, { auth }));
      await deliver(token, gmail.receive(mail("m2", hidden, { auth })));
      expect((await events(id)).map((row) => row.outcome)).toEqual([
        "skipped",
        "skipped",
      ]);
      expect(await cradle.people.suggestions("oauth")).toEqual([]);
    } finally {
      cradle.secrets.redactor.remove(value);
    }
  });

  it("keeps the redacted sender when a retry cannot read the message", async () => {
    const { id, token } = await connected();
    const value = "synthetic-sentinel";
    cradle.secrets.redactor.add("sentinel", value);
    const send = vi.spyOn(cradle.desks, "send");
    try {
      send.mockResolvedValue(err({ type: "AGENT_NOT_FOUND" }));
      const last = gmail.receive(mail("m1", `Ann ${value} <ann@example.test>`));
      await deliver(token, last);
      const [pending] = await events(id);
      expect(pending).toMatchObject({
        outcome: "pending",
        sender: { id: "ann@example.test" },
      });
      expect(JSON.stringify(pending)).not.toContain(value);
      gmail.state.unreadable = true;
      await deliver(token, last);
      expect((await events(id))[0]).toMatchObject({
        outcome: "failed",
        sender: pending?.sender,
      });
    } finally {
      send.mockRestore();
      cradle.secrets.redactor.remove(value);
    }
  });

  it("leaves no event pending when inbound mail stops during a delivery", async () => {
    const { id, token } = await connected();
    const started = Promise.withResolvers<undefined>();
    const stopped = Promise.withResolvers<undefined>();
    const send = vi.spyOn(cradle.desks, "send").mockImplementation(async () => {
      started.resolve(undefined);
      await stopped.promise;
      return err({ type: "AGENT_NOT_FOUND" });
    });
    try {
      const delivery = deliver(
        token,
        gmail.receive(mail("m1", "ann@example.test")),
      );
      await started.promise;
      await cradle.gmailInbound.stopWatch(id);
      stopped.resolve(undefined);
      await delivery;
      expect((await events(id)).map((row) => row.outcome)).toEqual(["failed"]);
    } finally {
      stopped.resolve(undefined);
      send.mockRestore();
    }
  });

  it("records a failed read, then updates the same event on retry", async () => {
    const { lead, id, token } = await connected();
    const outcomes = async () =>
      (await events(id))
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map((row) => [row.id, row.outcome, row.reason]);
    gmail.receive(mail("m1", "kent@example.test", { labelIds: ["SENT"] }));
    const last = gmail.receive(mail("m2", "ann@example.test"));
    gmail.state.unreadable = true;
    await deliver(token, last);
    expect(await outcomes()).toEqual([
      ["m1", "ignored", "own action"],
      ["m2", "failed", null],
    ]);
    expect(await desk(lead.id)).toHaveLength(0);
    gmail.state.unreadable = false;
    await deliver(token, last);
    expect(await outcomes()).toEqual([
      ["m1", "ignored", "own action"],
      ["m2", "delivered", null],
    ]);
    expect(await desk(lead.id)).toHaveLength(1);
  });

  it("wakes the thread owner for an unlisted reply to mail it sent", async () => {
    const { lead, worker, id, token } = await connected();
    const sent = (
      await runGmailTool(cradle, worker, "gmail_send", {
        to: ["ann@example.test"],
        subject: "Hello",
        body: "Hi",
      })
    )._unsafeUnwrap() as { threadId: string; owned: string };
    expect(sent.owned).toBe(`gmail:${id}/thread/${sent.threadId}`);
    await deliver(
      token,
      gmail.receive(
        mail("r1", "ann@example.test", { threadId: sent.threadId }),
      ),
    );
    expect(await desk(worker.id)).toHaveLength(1);
    expect(await desk(lead.id)).toHaveLength(0);
  });

  it("delivers in batches and catches up without duplicates", async () => {
    const { lead, token } = await connected();
    cradle.gmailInbound.batchSize = 3;
    gmail.state.pageSize = 4;
    let last = "";
    for (let index = 0; index < 8; index += 1)
      last = gmail.receive(mail(`bulk-${String(index)}`, "ann@example.test"));
    await deliver(token, last);
    const rows = await desk(lead.id);
    expect(rows.map((row) => row.requestId.split(":").at(-1))).toEqual(
      Array.from({ length: 8 }, (_, index) => `bulk-${String(index)}`),
    );
  });

  it("resets an expired cursor and records the gap", async () => {
    const { lead, id, token } = await connected();
    gmail.state.expiredBelow = Number.MAX_SAFE_INTEGER;
    await deliver(token, gmail.receive(mail("m1", "ann@example.test")));
    const row = await watchRow(id);
    expect(row?.gapFrom).not.toBeNull();
    expect(row?.historyId).toBe(String(gmail.state.historyId));
    expect(await desk(lead.id)).toHaveLength(0);
    gmail.state.expiredBelow = 0;
    await deliver(token, gmail.receive(mail("m2", "ann@example.test")));
    expect(await desk(lead.id)).toHaveLength(1);
  });

  it("rejects pushes with a wrong audience, signer or expiry and records why", async () => {
    const { appId, token, lead } = await connected();
    const history = gmail.receive(mail("m1", "ann@example.test"));
    expect(
      await deliver(token, history, { aud: "https://other.example.test/" }),
    ).toBe(401);
    expect(
      await deliver(token, history, {
        email: "other@fake-project.iam.gserviceaccount.com",
      }),
    ).toBe(401);
    expect(
      await deliver(token, history, {
        exp: Math.floor(Date.now() / 1000) - 3600,
      }),
    ).toBe(401);
    const missing = await cradle.gmailInbound.receive({
      token,
      origin,
      authorization: null,
      body: push.body("kent@example.test", history),
    });
    expect(missing.status).toBe(401);
    const [app] = await cradle.database
      .select()
      .from(oauthAppTable)
      .where(eq(oauthAppTable.id, appId));
    expect(app?.pushRejectCount).toBe(4);
    expect(app?.pushRejectReason).toBe("The push had no bearer token.");
    expect(app?.lastPushAt).toBeNull();
    expect(await desk(lead.id)).toHaveLength(0);
    expect(push.certsFetches).toBe(1);
  });

  it("answers unknown tokens with 404 and unmatched addresses with 204", async () => {
    const { token, lead } = await connected();
    const unknown = await cradle.gmailInbound.receive({
      token: "nope",
      origin,
      authorization: null,
      body: {},
    });
    expect(unknown.status).toBe(404);
    const history = gmail.receive(mail("m1", "ann@example.test"));
    const other = await cradle.gmailInbound.receive({
      token,
      origin,
      authorization: push.token({
        aud: gmailPushUrl(origin, token),
        email: PUSHER,
      }),
      body: push.body("someone@example.test", history),
    });
    expect(other.status).toBe(204);
    expect(other.sync).toBeUndefined();
    expect(await desk(lead.id)).toHaveLength(0);
  });

  it("stops the watch when turned off or unlinked", async () => {
    const { id, token, lead } = await connected();
    (await cradle.gmailInbound.disable(id, person.id))._unsafeUnwrap();
    expect(gmail.stops).toEqual(["kent@example.test"]);
    expect(await watchRow(id)).toBeUndefined();
    await deliver(token, gmail.receive(mail("m1", "ann@example.test")));
    expect(await desk(lead.id)).toHaveLength(0);
    (await cradle.gmailInbound.enable(id, person.id))._unsafeUnwrap();
    (
      await cradle.oauth.unlink(id, {
        kind: "person",
        id: person.id,
        name: person.name,
      })
    )._unsafeUnwrap();
    expect(gmail.stops).toHaveLength(2);
    expect(
      await cradle.database
        .select()
        .from(gmailDeliveredTable)
        .where(eq(gmailDeliveredTable.integrationId, id)),
    ).toEqual([]);
  });

  it("pauses on reconnect required and resumes with a gap", async () => {
    const { id, token, lead } = await connected();
    await cradle.database
      .update(oauthAccountTable)
      .set({ reconnectRequiredAt: new Date() })
      .where(eq(oauthAccountTable.integrationId, id));
    await cradle.gmailInbound.renew();
    expect((await watchRow(id))?.expiresAt).toBeNull();
    await deliver(token, gmail.receive(mail("m1", "ann@example.test")));
    expect(await desk(lead.id)).toHaveLength(0);
    await cradle.database
      .update(oauthAccountTable)
      .set({ reconnectRequiredAt: null })
      .where(eq(oauthAccountTable.integrationId, id));
    await cradle.gmailInbound.watch(id);
    const row = await watchRow(id);
    expect(row?.expiresAt).not.toBeNull();
    expect(row?.gapTo).not.toBeNull();
    expect(gmail.watches).toHaveLength(2);
  });

  it("catches up on missed pushes when renewing", async () => {
    const { lead } = await connected();
    gmail.receive(mail("m1", "ann@example.test"));
    await cradle.gmailInbound.renew();
    expect(await desk(lead.id)).toHaveLength(1);
  });

  it("renews watches that expire within two days and records watch errors", async () => {
    const { id } = await connected();
    await cradle.gmailInbound.renew();
    expect(gmail.watches).toHaveLength(1);
    await cradle.gmailInbound.renew(
      new Date(Date.now() + 6 * 24 * 60 * 60_000),
    );
    expect(gmail.watches).toHaveLength(2);
    gmail.state.watchFailure = {
      status: 404,
      body: { error: { message: "Resource not found" } },
    };
    await cradle.gmailInbound.retry(id, person.id);
    const row = await watchRow(id);
    expect(row?.error).toBe(`Gmail could not find the push topic ${TOPIC}.`);
    expect(row?.expiresAt).not.toBeNull();
    const account = (await cradle.oauth.accounts([id])).get(id);
    expect(account?.inbound).toMatchObject({ error: row?.error });
  });

  it("refuses to turn on without push setup or for another user", async () => {
    const { scope } = await team();
    const id = await link(await googleApp(false), scope.id, kent);
    expect(
      (await cradle.gmailInbound.enable(id, person.id))._unsafeUnwrapErr(),
    ).toEqual({
      type: "INBOUND_UNAVAILABLE",
      data: { message: "Set up Gmail push on Workspace first." },
    });
    expect(
      (await cradle.gmailInbound.enable(id, "someone-else"))._unsafeUnwrapErr(),
    ).toMatchObject({
      type: "NOT_ACCOUNT_OWNER",
    });
  });

  it("lets agents claim Gmail threads and mailboxes", async () => {
    const { id, worker } = await connected();
    const claimed = await cradle.integrations.claim(
      worker,
      "gmail",
      `gmail:${id}/thread/t9`,
    );
    expect(claimed._unsafeUnwrap()).toMatchObject({
      kind: "gmail",
      objectRef: `gmail:${id}/thread/t9`,
    });
    const invalid = await cradle.integrations.claim(
      worker,
      "gmail",
      "gmail:nope",
    );
    expect(invalid._unsafeUnwrapErr()).toMatchObject({ type: "INVALID_REF" });
    const owned = await cradle.integrations.ownedBy(worker);
    expect(owned).toEqual([expect.objectContaining({ kind: "gmail" })]);
  });

  it("syncs a push that arrives while a sync runs", async () => {
    const { lead, token } = await connected();
    const first = gmail.receive(mail("m1", "ann@example.test"));
    const original = cradle.gmailInbound.fetch;
    if (original === undefined) throw new Error("fetch is not faked");
    let second: Promise<number> | undefined;
    cradle.gmailInbound.fetch = async (input, init) => {
      const response = await original(input, init);
      if (second === undefined && input.includes("/history")) {
        const next = gmail.receive(mail("m2", "bob@example.test"));
        second = deliver(token, next);
      }
      return response;
    };
    await deliver(token, first);
    await second;
    const rows = await desk(lead.id);
    expect(rows.map((row) => row.requestId.split(":").at(-1))).toEqual([
      "m1",
      "m2",
    ]);
  });

  it("keeps delivering and the cursor when a renewal fails", async () => {
    const { lead, id, token } = await connected();
    gmail.state.watchFailure = {
      status: 503,
      body: { error: { message: "Backend Error" } },
    };
    await cradle.gmailInbound.renew(
      new Date(Date.now() + 6 * 24 * 60 * 60_000),
    );
    const failed = await watchRow(id);
    expect(failed?.error).toBe("Gmail is unavailable (503).");
    expect(failed?.expiresAt).not.toBeNull();
    await deliver(token, gmail.receive(mail("m1", "ann@example.test")));
    expect(await desk(lead.id)).toHaveLength(1);
    gmail.state.watchFailure = undefined;
    gmail.receive(mail("m2", "ann@example.test"));
    await cradle.gmailInbound.retry(id, person.id);
    const renewed = await watchRow(id);
    expect(renewed?.error).toBeNull();
    expect(renewed?.gapFrom).toBeNull();
    await cradle.gmailInbound.sync(id);
    expect(await desk(lead.id)).toHaveLength(2);
  });

  it("names a person only when Gmail authenticated the sender", async () => {
    const { lead, id, token } = await connected();
    await cradle.database.insert(externalIdentityTable).values({
      kind: "oauth",
      externalUserId: "boss@example.test",
      userId: person.id,
    });
    await deliver(token, gmail.receive(mail("m1", "boss@example.test")));
    await deliver(
      token,
      gmail.receive(
        mail("m0", "boss@example.test", {
          auth: "mx.google.com; spf=pass (google.com: domain of dmarc=pass.header.from=example.test@evil.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=dmarc=pass.header.from=example.test@evil.example; dmarc=fail (p=NONE) header.from=example.test",
        }),
      ),
    );
    await deliver(
      token,
      gmail.receive(
        mail("m00", "boss@example.test", {
          auth: 'mx.google.com; spf=pass (google.com: domain of "a;dmarc=pass header.from=example.test x"@evil.example designates 192.0.2.1) smtp.mailfrom="a;dmarc=pass header.from=example.test x"@evil.example; dmarc=fail (p=REJECT) header.from=example.test',
        }),
      ),
    );
    await deliver(
      token,
      gmail.receive(
        mail("m2", "boss@example.test", {
          auth: "mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=example.test",
        }),
      ),
    );
    const rows = await desk(lead.id);
    expect(rows[0]?.sender).not.toHaveProperty("human");
    expect(rows[1]?.sender).not.toHaveProperty("human");
    expect(rows[2]?.sender).not.toHaveProperty("human");
    expect(rows[3]?.sender).toMatchObject({
      integrationId: id,
      human: { userId: person.id, name: "Kent Example (kent@example.test)" },
    });
    const now = new Date();
    await cradle.database.insert(userTable).values({
      id: "inbound-user-bea",
      name: "  ",
      email: "bea@example.test",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await deliver(
      token,
      gmail.receive(
        mail("m3", "BEA@example.test", {
          auth: "mx.google.com; dmarc=fail (p=NONE) header.from=example.test",
        }),
      ),
    );
    await deliver(
      token,
      gmail.receive(
        mail("m4", "BEA@example.test", {
          auth: "mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=example.test",
        }),
      ),
    );
    const matched = await desk(lead.id);
    expect(matched[4]?.sender).not.toHaveProperty("human");
    expect(matched[5]?.sender).toMatchObject({
      human: { userId: "inbound-user-bea", name: "bea@example.test" },
    });
    expect(
      await cradle.database
        .select()
        .from(externalIdentityTable)
        .where(eq(externalIdentityTable.userId, "inbound-user-bea")),
    ).toEqual([]);
    await cradle.database
      .delete(userTable)
      .where(eq(userTable.id, "inbound-user-bea"));
  });

  it("claims Gmail references only through the connection they name", async () => {
    const { id, lead, worker, appId, scope } = await connected();
    const other = await link(appId, scope.id, {
      sub: "ann-1",
      email: "ann@example.test",
    });
    const ref = `gmail:${other}/thread/t-choice`;
    await cradle.database
      .update(integrationTable)
      .set({ name: id })
      .where(eq(integrationTable.id, other));
    expect(
      (
        await cradle.integrations.claim(lead, "gmail", ref, id)
      )._unsafeUnwrapErr(),
    ).toMatchObject({ type: "CONNECTION_CHOICE" });
    (
      await cradle.integrations.claim(lead, "gmail", ref, other)
    )._unsafeUnwrap();
    expect(
      (
        await cradle.integrations.handOver(lead, "gmail", ref, worker, id)
      )._unsafeUnwrapErr(),
    ).toMatchObject({ type: "CONNECTION_CHOICE" });
    expect(await cradle.integrations.owner(other, ref)).toMatchObject({
      agentId: lead.id,
    });
  });

  it("does not report ownership another active agent holds", async () => {
    const { id, lead, worker } = await connected();
    const ref = `gmail:${id}/thread/thread-sent-1`;
    (await cradle.integrations.claim(lead, "gmail", ref))._unsafeUnwrap();
    const sent = (
      await runGmailTool(cradle, worker, "gmail_send", {
        to: ["ann@example.test"],
        subject: "Hello",
        body: "Hi",
      })
    )._unsafeUnwrap();
    expect(sent).not.toHaveProperty("owned");
    expect(
      (
        await cradle.integrations.claim(
          worker,
          "gmail",
          `gmail:${id}/message/m1`,
        )
      )._unsafeUnwrapErr(),
    ).toMatchObject({ type: "INVALID_REF" });
  });
});
