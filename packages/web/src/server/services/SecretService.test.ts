import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { ScopeActor } from "@/definitions/scope.defn";
import { agentTable } from "@/server/database/agent.schema";
import { secretTable } from "@/server/database/secret.schema";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { SecretService } from "@/server/services/SecretService";
import { newAgentProcess } from "@/server/testAgents";
import { useTestDependencies } from "@/server/testUtils";

const kent = { kind: "person", id: "user-1", name: "Kent" } as const;

describe("SecretService", () => {
  const { getContainer: getBase, nukeAppState } = useTestDependencies();
  let agentProcess: ReturnType<typeof newAgentProcess> | undefined;

  function getContainer() {
    agentProcess ??= newAgentProcess(getBase().cradle);
    return { cradle: agentProcess.cradle };
  }

  beforeEach(async () => {
    await nukeAppState();
  });

  afterEach(async () => {
    await agentProcess?.close();
    agentProcess = undefined;
  });

  async function newScope(name: string) {
    return (
      await getContainer().cradle.scopes.create({ name }, kent)
    )._unsafeUnwrap();
  }

  async function newAgent(
    name: string,
    scopeId: string,
    options: { administrator?: boolean } = {},
  ) {
    const [row] = await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 6),
        name,
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId,
        administrator: options.administrator ?? false,
      })
      .returning();
    if (row === undefined) throw new Error("No agent");
    return row;
  }

  function actor(agent: typeof agentTable.$inferSelect) {
    return {
      kind: "agent",
      id: agent.id,
      name: agent.name,
      address: agent.address,
    } as const satisfies ScopeActor;
  }

  async function newSecret(key: string, value?: string) {
    const { secrets } = getContainer().cradle;
    const secret = (
      await secrets.create({ key, description: "" })
    )._unsafeUnwrap();
    if (value !== undefined)
      (await secrets.setValue(secret.id, value, kent))._unsafeUnwrap();
    return secret;
  }

  it("creates a secret that nobody can use and keeps keys unique", async () => {
    const { secrets, database } = getContainer().cradle;
    const web = await newScope("Web");
    const dev = await newAgent("Dev", web.id);
    const secret = await newSecret("github", "ghp_secret");

    expect(secret.grants).toEqual([]);
    expect(
      (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_GRANTED", data: { key: "github" } });
    expect(
      (
        await secrets.authorize({ kind: "scope", id: web.id }, secret.id)
      ).isErr(),
    ).toBe(true);
    expect(
      (
        await secrets.create({ key: "github", description: "" })
      )._unsafeUnwrapErr().type,
    ).toBe("KEY_TAKEN");
    const [row] = await database
      .select()
      .from(secretTable)
      .where(eq(secretTable.id, secret.id));
    expect(row?.value).not.toContain("ghp_secret");
    expect(
      JSON.stringify((await secrets.get(secret.id))._unsafeUnwrap()),
    ).not.toContain("ghp_secret");
  });

  it("grants to an agent or a whole scope, including agents that join later", async () => {
    const { secrets, agents } = getContainer().cradle;
    const web = await newScope("Web");
    const ops = await newScope("Ops");
    const dev = await newAgent("Dev", web.id);
    const other = await newAgent("Other", ops.id);
    const secret = await newSecret("github", "token");

    const granted = (
      await secrets.grant(secret.id, [{ kind: "scope", id: web.id }], kent)
    )._unsafeUnwrap();
    expect(granted.grants).toMatchObject([
      {
        recipient: { kind: "scope", id: web.id, name: "Web" },
        agentCount: 1,
        grantedBy: kent,
      },
    ]);
    expect(
      (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrap(),
    ).toEqual({ T: "token" });
    expect((await secrets.resolve(other.id, { T: "github" })).isErr()).toBe(
      true,
    );

    const late = await newAgent("Late", web.id);
    expect((await secrets.resolve(late.id, { T: "github" })).isOk()).toBe(true);

    (await agents.move(dev.id, ops.id))._unsafeUnwrap();
    expect((await secrets.resolve(dev.id, { T: "github" })).isErr()).toBe(true);
  });

  it("keeps an agent grant when the agent moves and denies archived agents", async () => {
    const { secrets, agents } = getContainer().cradle;
    const web = await newScope("Web");
    const ops = await newScope("Ops");
    const dev = await newAgent("Dev", web.id);
    const secret = await newSecret("github", "token");
    (
      await secrets.grant(secret.id, [{ kind: "agent", id: dev.id }], kent)
    )._unsafeUnwrap();

    (await agents.move(dev.id, ops.id))._unsafeUnwrap();
    expect((await secrets.resolve(dev.id, { T: "github" })).isOk()).toBe(true);
    expect(
      (await secrets.usable({ kind: "agent", id: dev.id })).map((s) => [
        s.key,
        s.via,
      ]),
    ).toEqual([["github", ["agent"]]]);

    (await agents.archive(dev.id))._unsafeUnwrap();
    expect((await secrets.resolve(dev.id, { T: "github" })).isErr()).toBe(true);
    expect(await secrets.usable({ kind: "agent", id: dev.id })).toEqual([]);
  });

  it("lets only people and administrators grant and revoke, and logs each change", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const admin = await newAgent("Admin", web.id, { administrator: true });
    const manager = await newAgent("Manager", web.id);
    const secret = await newSecret("github", "token");

    expect(
      (
        await secrets.grant(
          secret.id,
          [{ kind: "agent", id: manager.id }],
          actor(manager),
        )
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_FORBIDDEN");
    expect((await secrets.resolve(manager.id, { T: "github" })).isErr()).toBe(
      true,
    );

    const self = (
      await secrets.grant(
        secret.id,
        [{ kind: "agent", id: admin.id }],
        actor(admin),
      )
    )._unsafeUnwrap();
    expect(self.grants[0]?.grantedBy).toEqual(actor(admin));
    expect(
      (
        await secrets.revoke(
          secret.id,
          { kind: "agent", id: admin.id },
          actor(manager),
        )
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_FORBIDDEN");
    (
      await secrets.revoke(secret.id, { kind: "agent", id: admin.id }, kent)
    )._unsafeUnwrap();
    expect((await secrets.resolve(admin.id, { T: "github" })).isErr()).toBe(
      true,
    );

    const events = (await secrets.history(secret.id)).events.toReversed();
    expect(
      events.map((event) => [event.change, event.recipient.name, event.actor]),
    ).toEqual([
      ["granted", "Admin", actor(admin)],
      ["revoked", "Admin", kent],
    ]);
  });

  it("stops an administrator from granting after the capability is revoked", async () => {
    const { secrets, agents } = getContainer().cradle;
    const web = await newScope("Web");
    const admin = await newAgent("Admin", web.id, { administrator: true });
    const secret = await newSecret("github");
    (await agents.setAdministrator(admin.id, false, kent))._unsafeUnwrap();

    expect(
      (
        await secrets.grant(
          secret.id,
          [{ kind: "scope", id: web.id }],
          actor(admin),
        )
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_FORBIDDEN");
  });

  it("grants a declared secret to its declarer only and keeps the key from other agents", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const dev = await newAgent("Dev", web.id);
    const peer = await newAgent("Peer", web.id);

    const declared = (
      await secrets.declare({
        agent: actor(dev),
        key: "registry",
        description: "Registry token",
      })
    )._unsafeUnwrap();
    expect(declared.declaredBy).toMatchObject({ kind: "agent", id: dev.id });
    expect(declared.grants.map((grant) => grant.recipient.id)).toEqual([
      dev.id,
    ]);

    expect(
      (
        await secrets.declare({
          agent: actor(peer),
          key: "registry",
          description: undefined,
        })
      )._unsafeUnwrapErr().type,
    ).toBe("KEY_TAKEN");
    expect(
      (
        await secrets.setDeclaredValue({
          agent: actor(peer),
          key: "registry",
          value: "stolen",
          description: undefined,
        })
      )._unsafeUnwrapErr().type,
    ).toBe("NOT_DECLARER");

    (
      await secrets.setDeclaredValue({
        agent: actor(dev),
        key: "registry",
        value: "dev-token",
        description: undefined,
      })
    )._unsafeUnwrap();
    expect(
      (await secrets.resolve(dev.id, { T: "registry" }))._unsafeUnwrap(),
    ).toEqual({ T: "dev-token" });
    expect((await secrets.resolve(peer.id, { T: "registry" })).isErr()).toBe(
      true,
    );

    const again = (
      await secrets.declare({
        agent: actor(dev),
        key: "registry",
        description: "Changed",
      })
    )._unsafeUnwrap();
    expect(again.description).toBe("Changed");
    expect(again.grants).toHaveLength(1);
  });

  it("ends the declarer's control once the secret is shared or its grant is revoked", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const dev = await newAgent("Dev", web.id);
    const set = (key: string) =>
      secrets.setDeclaredValue({
        agent: actor(dev),
        key,
        value: "dev-token",
        description: undefined,
      });
    const shared = (await set("shared"))._unsafeUnwrap();
    (
      await secrets.grant(shared.id, [{ kind: "scope", id: web.id }], kent)
    )._unsafeUnwrap();
    expect((await set("shared"))._unsafeUnwrapErr().type).toBe("NOT_DECLARER");
    const revoked = (await set("revoked"))._unsafeUnwrap();
    (
      await secrets.revoke(revoked.id, { kind: "agent", id: dev.id }, kent)
    )._unsafeUnwrap();
    expect((await set("revoked"))._unsafeUnwrapErr().type).toBe("NOT_DECLARER");
  });

  it("does not let an agent set the value of a secret a person created", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const dev = await newAgent("Dev", web.id);
    const secret = await newSecret("github", "person-token");
    (
      await secrets.grant(secret.id, [{ kind: "agent", id: dev.id }], kent)
    )._unsafeUnwrap();

    expect(
      (
        await secrets.setDeclaredValue({
          agent: actor(dev),
          key: "github",
          value: "replaced",
          description: undefined,
        })
      )._unsafeUnwrapErr().type,
    ).toBe("NOT_DECLARER");
    expect(
      (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrap(),
    ).toEqual({ T: "person-token" });
  });

  it("reports missing values and keys before returning any value", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const dev = await newAgent("Dev", web.id);
    const empty = await newSecret("empty");
    const full = await newSecret("full", "value");
    (
      await secrets.grant(empty.id, [{ kind: "agent", id: dev.id }], kent)
    )._unsafeUnwrap();
    (
      await secrets.grant(full.id, [{ kind: "agent", id: dev.id }], kent)
    )._unsafeUnwrap();

    expect(
      (
        await secrets.resolve(dev.id, { A: "full", B: "empty" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NO_VALUE", data: { key: "empty" } });
    expect(
      (await secrets.resolve(dev.id, { A: "missing" }))._unsafeUnwrapErr(),
    ).toEqual({ type: "SECRET_NOT_FOUND", data: { key: "missing" } });
    expect(
      (await secrets.resolve(dev.id, { "1A": "full" }))._unsafeUnwrapErr().type,
    ).toBe("INVALID_ENV_NAME");
  });

  it("ignores duplicate grants and rejects unknown recipients", async () => {
    const { secrets } = getContainer().cradle;
    const web = await newScope("Web");
    const secret = await newSecret("github");
    const recipient = { kind: "scope", id: web.id } as const;

    (
      await secrets.grant(secret.id, [recipient, recipient], kent)
    )._unsafeUnwrap();
    const again = (
      await secrets.grant(secret.id, [recipient], kent)
    )._unsafeUnwrap();
    expect(again.grants).toHaveLength(1);
    expect((await secrets.history(secret.id)).events).toHaveLength(1);
    expect(
      (
        await secrets.grant(
          secret.id,
          [{ kind: "agent", id: randomUUID() }],
          kent,
        )
      )._unsafeUnwrapErr().type,
    ).toBe("RECIPIENT_NOT_FOUND");
    expect(
      (
        await secrets.revoke(secret.id, { grantId: randomUUID() }, kent)
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_NOT_FOUND");
  });

  it("loads stored values for redaction and rejects another key", async () => {
    const { secrets, database, secretCipher } = getContainer().cradle;
    await newSecret("github", "ghp_secret");
    expect(secrets.redactor.redact("ghp_secret")).toBe("[secret github]");

    const fresh = new SecretService({ database, secretCipher });
    await fresh.loadRedactions();
    expect(fresh.redactor.redact("ghp_secret")).toBe("[secret github]");

    const wrongKey = new SecretService({
      database,
      secretCipher: new CredentialCipher(Buffer.alloc(32, 9), "agent-secrets"),
    });
    await expect(wrongKey.loadRedactions()).rejects.toThrow(
      /SECRETS_ENCRYPTION_KEY/,
    );
  });
});
