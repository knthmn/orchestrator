import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { InboundDetails } from "@/definitions/integrationEvent.defn";
import { userTable } from "@/server/database/auth.schema";
import {
  externalIdentityTable,
  gmailEventTable,
  integrationTable,
} from "@/server/database/integration.schema";
import {
  triggerRunTable,
  triggerTable,
} from "@/server/database/trigger.schema";
import { useTestDependencies } from "@/server/testUtils";

const DAY_MS = 86_400_000;

describe("PeopleService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(async () => {
    await nukeAppState();
    const now = new Date();
    const user = (id: string, name: string) => ({
      id,
      name,
      email: `${id}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await getContainer()
      .cradle.database.insert(userTable)
      .values([user("bob", "Bob"), user("ann", "Ann")]);
  });

  async function connection(kind: string) {
    const { database } = getContainer().cradle;
    const id = randomUUID();
    const triggerId = randomUUID();
    await database.insert(integrationTable).values({
      id,
      kind,
      name: `${kind} ${id}`,
      authMode: kind === "oauth" ? "oauth_account" : "token",
      allowUnknownSenders: false,
      config: {},
    });
    await database.insert(triggerTable).values({
      id: triggerId,
      name: id,
      kind: "webhook",
      integrationId: id,
      integrationHandler: "events",
      allowedHosts: [],
      createdBy: { type: "user", userId: "ann", name: "Ann" },
      failing: false,
    });
    const event = (
      userId: string,
      ageMs: number,
      details: Partial<InboundDetails> = {},
    ) =>
      database.insert(triggerRunTable).values({
        id: randomUUID(),
        triggerId,
        runKey: randomUUID(),
        status: "empty",
        event: {},
        messages: [],
        log: [],
        inbound: {
          externalUser: { id: userId, handle: `handle-${userId}` },
          ...details,
        },
        startedAt: new Date(Date.now() - ageMs),
      });
    return { id, event };
  }

  it("lists everyone who can sign in with their linked accounts", async () => {
    const { database, people } = getContainer().cradle;
    await database.insert(externalIdentityTable).values({
      kind: "github",
      externalUserId: "7",
      userId: "ann",
      handle: "ann",
      source: "signin",
    });
    expect(await people.list()).toMatchObject([
      {
        id: "ann",
        accounts: [{ kind: "github", externalUserId: "7", source: "signin" }],
      },
      { id: "bob", accounts: [] },
    ]);
  });

  it("suggests recent unlinked senders of the service, latest first", async () => {
    const { database, people } = getContainer().cradle;
    const github = await connection("github");
    const gitlab = await connection("gitlab");
    await github.event("1", 2 * DAY_MS);
    await github.event("2", DAY_MS, { reason: "unreadable" });
    await github.event("1", 3 * DAY_MS);
    await github.event("3", 31 * DAY_MS);
    await github.event("4", DAY_MS, { reason: "own action" });
    await github.event("5", DAY_MS, { reason: "invalid signature" });
    await github.event("6", DAY_MS);
    await gitlab.event("8", DAY_MS);
    await database.insert(externalIdentityTable).values({
      kind: "github",
      externalUserId: "6",
      userId: "bob",
    });
    expect(
      (await people.suggestions("github")).map((item) => [item.id, item.label]),
    ).toEqual([
      ["2", "handle-2"],
      ["1", "handle-1"],
    ]);
  });

  it("suggests Gmail senders only when their mail passed the sender check", async () => {
    const { database, people } = getContainer().cradle;
    const { id } = await connection("oauth");
    const mail = (
      messageId: string,
      values: Partial<typeof gmailEventTable.$inferInsert>,
    ) => ({
      integrationId: id,
      messageId,
      receivedAt: new Date(),
      senderAddress: `${messageId}@example.test`,
      senderVerified: true,
      outcome: "skipped" as const,
      ...values,
    });
    await database
      .insert(gmailEventTable)
      .values([
        mail("verified", {}),
        mail("forged", { senderVerified: false }),
        mail("own", { outcome: "ignored", reason: "own action" }),
      ]);
    expect((await people.suggestions("oauth")).map((item) => item.id)).toEqual([
      "verified@example.test",
    ]);
  });

  it("links a suggested sender to the user and refuses every other one", async () => {
    const { people } = getContainer().cradle;
    const github = await connection("github");
    await github.event("1", DAY_MS);
    await github.event("5", DAY_MS, { reason: "invalid signature" });
    const ref = (externalUserId: string) => ({
      kind: "github",
      externalUserId,
    });
    expect(
      (await people.linkSuggested("ann", ref("1")))._unsafeUnwrap(),
    ).toMatchObject({ handle: "handle-1", user: { id: "ann" } });
    for (const id of ["1", "5", "unseen"])
      expect(
        (await people.linkSuggested("bob", ref(id)))._unsafeUnwrapErr(),
      ).toEqual({ type: "NOT_SUGGESTED" });
  });

  it("keeps equal GitLab user IDs on two instances apart", async () => {
    const { people } = getContainer().cradle;
    const gitlab = await connection("gitlab");
    await gitlab.event("7", DAY_MS);
    await gitlab.event("gitlab.example.com/7", 2 * DAY_MS);
    (
      await people.linkSuggested("ann", { kind: "gitlab", externalUserId: "7" })
    )._unsafeUnwrap();
    expect((await people.suggestions("gitlab")).map(({ id }) => id)).toEqual([
      "gitlab.example.com/7",
    ]);
    (
      await people.linkSuggested("bob", {
        kind: "gitlab",
        externalUserId: "gitlab.example.com/7",
      })
    )._unsafeUnwrap();
    expect(
      (await people.list()).map(({ id, accounts }) => [
        id,
        accounts.map((account) => account.externalUserId),
      ]),
    ).toEqual([
      ["ann", ["7"]],
      ["bob", ["gitlab.example.com/7"]],
    ]);
  });

  it("keeps the shown name of a sender without a handle", async () => {
    const { people } = getContainer().cradle;
    const notion = await connection("notion");
    await notion.event("n1", DAY_MS, {
      externalUser: { id: "n1", displayName: "Robin" },
    });
    expect(
      (
        await people.linkSuggested("ann", {
          kind: "notion",
          externalUserId: "n1",
        })
      )._unsafeUnwrap().handle,
    ).toBe("Robin");
  });

  it("stores a Gmail address the way incoming mail names it", async () => {
    const { integrations } = getContainer().cradle;
    expect(
      (
        await integrations.addIdentity("ann", {
          kind: "oauth",
          externalUserId: "Casey@Example.Test",
        })
      )._unsafeUnwrap().externalUserId,
    ).toBe("casey@example.test");
  });

  it("redacts suggested names and leaves out senders with a redacted ID", async () => {
    const { people, secrets } = getContainer().cradle;
    const value = "synthetic-sentinel";
    const github = await connection("github");
    await github.event("1", DAY_MS, {
      externalUser: { id: "1", handle: `sky-${value}` },
    });
    await github.event("x", DAY_MS, { externalUser: { id: `id-${value}` } });
    await github.event("y", DAY_MS, {
      externalUser: { id: "id-[secret other]" },
    });
    await github.event("z", DAY_MS, {
      externalUser: { id: `${"c".repeat(195)}[sec` },
    });
    secrets.redactor.add("sentinel", value);
    try {
      expect(await people.suggestions("github")).toMatchObject([
        {
          id: "1",
          handle: "sky-[secret sentinel]",
          label: "sky-[secret sentinel]",
        },
      ]);
    } finally {
      secrets.redactor.remove(value);
    }
  });

  it("keeps a private value hidden in suggestions after it is replaced or deleted", async () => {
    const { database, people, secrets } = getContainer().cradle;
    const value = "late-sentinel";
    const github = await connection("github");
    await github.event("1", DAY_MS, {
      externalUser: { id: "1", handle: `sky-${value}` },
    });
    const [trigger] = await database.select().from(triggerTable);
    const write = (set: { name: string; value: string }[], remove: string[]) =>
      database.transaction((tx) =>
        secrets.writePrivateSecrets(tx, {
          triggerId: trigger?.id ?? "",
          purpose: "handler",
          set,
          remove,
          setBy: { kind: "person", id: "ann", name: "Ann" },
        }),
      );
    const label = async () => (await people.suggestions("github"))[0]?.label;
    expect(await label()).toBe(`sky-${value}`);
    await write([{ name: "token", value }], []);
    expect(await label()).toBe("sky-[secret token]");
    await write([{ name: "token", value: "another-value" }], []);
    expect(await label()).toBe("sky-[secret token]");
    await write([], ["token"]);
    expect(await label()).toBe("sky-[secret token]");
  });
});
