import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { secretAgentTable, secretTable } from "@/server/database/secret.schema";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { SecretService } from "@/server/services/SecretService";
import { useTestDependencies } from "@/server/testUtils";

const agentInput = {
  role: "",
  instructions: "",
} as const;

const person = { kind: "person" as const, id: "user-1", name: "Ann" };

describe("SecretService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(async () => {
    await nukeAppState();
  });

  async function newScope(name: string) {
    const { scopes } = getContainer().cradle;
    return (await scopes.create({ name }, person))._unsafeUnwrap();
  }

  async function newAgent(name: string, scopeId?: string) {
    const [row] = await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name,
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId: scopeId ?? (await getContainer().cradle.scopes.first()).id,
        ...agentInput,
      })
      .returning();
    if (row === undefined) throw new Error("No agent");
    return row;
  }

  it("refuses grant and revoke requests from a manager of a different scope", async () => {
    const { secrets, database } = getContainer().cradle;
    const manager = await newAgent("Manager");
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const team = await newScope("Team");
    const worker = await newAgent("Worker", team.id);
    const secret = (
      await secrets.create({
        scopeId: team.id,
        key: "token",
        description: "",
        agentIds: [],
      })
    )._unsafeUnwrap();
    const issuer = { agentId: manager.id };
    expect(
      (await secrets.grant(secret.id, worker.id, issuer))._unsafeUnwrapErr(),
    ).toEqual({ type: "GRANT_FORBIDDEN" });
    (await secrets.grant(secret.id, worker.id))._unsafeUnwrap();
    expect(
      (await secrets.revoke(secret.id, worker.id, issuer))._unsafeUnwrapErr(),
    ).toEqual({ type: "GRANT_FORBIDDEN" });
    expect((await secrets.get(secret.id))._unsafeUnwrap().agentIds).toEqual([
      worker.id,
    ]);
  });

  it("keeps issued grants after archiving or removing management authority", async () => {
    const { secrets, database } = getContainer().cradle;
    const project = await newScope("Project");
    const manager = await newAgent("Manager", project.id);
    const worker = await newAgent("Worker", project.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const secret = (
      await secrets.create({
        key: "token",
        description: "",
        scopeId: project.id,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    await database
      .update(agentTable)
      .set({ managesScope: false, archivedAt: new Date() })
      .where(eq(agentTable.id, manager.id));
    expect(
      (await secrets.get(secret.id))._unsafeUnwrap().agentIds,
    ).toHaveLength(2);
  });

  it("restricts deletion of issuing agents and people without deleting their issued grants", async () => {
    const { secrets, database } = getContainer().cradle;
    const manager = await newAgent("Manager");
    const worker = await newAgent("Worker");
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    await database.insert(userTable).values({
      id: "issuer",
      name: "Alex",
      email: "alex@example.com",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const secret = (
      await secrets.create({
        scopeId: worker.scopeId,
        key: "token",
        description: "",
        agentIds: [worker.id],
        granter: { userId: "issuer", name: "Alex" },
      })
    )._unsafeUnwrap();
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    await expect(
      database.delete(agentTable).where(eq(agentTable.id, manager.id)),
    ).rejects.toThrow();
    await expect(
      database.delete(userTable).where(eq(userTable.id, "issuer")),
    ).rejects.toThrow();
    expect((await secrets.get(secret.id))._unsafeUnwrap().grants).toHaveLength(
      2,
    );
  });

  it("deduplicates recipients in updates and repeated declarations", async () => {
    const { secrets } = getContainer().cradle;
    const worker = await newAgent("Worker");
    const secret = (
      await secrets.create({
        scopeId: worker.scopeId,
        key: "token",
        description: "",
        agentIds: [],
      })
    )._unsafeUnwrap();
    const updated = (
      await secrets.update(secret.id, { grant: [worker.id, worker.id] })
    )._unsafeUnwrap();
    expect(updated.grants).toHaveLength(1);
    const declared = (
      await secrets.declare({
        scopeId: worker.scopeId,
        key: "token",
        description: undefined,
        agentIds: [worker.id, worker.id],
      })
    )._unsafeUnwrap();
    expect(declared.grants).toHaveLength(1);
  });

  it("creates secrets with grants and never returns or stores the plain value", async () => {
    const { secrets, database } = getContainer().cradle;
    const dev = await newAgent("Dev");
    const created = (
      await secrets.create({
        scopeId: dev.scopeId,
        key: "github",
        description: "GitHub token",
        agentIds: [dev.id],
      })
    )._unsafeUnwrap();

    const set = (
      await secrets.setValue(created.id, "ghp_secret")
    )._unsafeUnwrap();

    expect(set).toMatchObject({
      key: "github",
      agentIds: [dev.id],
      agentAddresses: [dev.address],
    });
    expect(set.valueSetAt).toBeInstanceOf(Date);
    expect(JSON.stringify(set)).not.toContain("ghp_secret");
    const [row] = await database
      .select()
      .from(secretTable)
      .where(eq(secretTable.id, created.id));
    expect(row?.value).toBeTypeOf("string");
    expect(row?.value).not.toContain("ghp_secret");
    expect(
      (
        await secrets.create({
          scopeId: (await getContainer().cradle.scopes.first()).id,
          key: "github",
          description: "",
          agentIds: [],
        })
      )._unsafeUnwrapErr().type,
    ).toBe("KEY_TAKEN");
  });

  it("changes only the grants it is given", async () => {
    const { secrets } = getContainer().cradle;
    const lead = await newAgent("Lead");
    const dev = await newAgent("Dev");
    const created = (
      await secrets.create({
        scopeId: dev.scopeId,
        key: "github",
        description: "",
        agentIds: [lead.id],
      })
    )._unsafeUnwrap();

    const granted = await secrets.update(created.id, { grant: [dev.id] });
    const revoked = await secrets.update(created.id, { revoke: [dev.id] });

    expect(granted._unsafeUnwrap().agentAddresses).toEqual(
      [dev.address, lead.address].toSorted(),
    );
    expect(revoked._unsafeUnwrap().agentAddresses).toEqual([lead.address]);
  });

  it("resolves only granted secrets with a value", async () => {
    const { secrets } = getContainer().cradle;
    const dev = await newAgent("Dev");
    const other = await newAgent("Other");
    const secret = (
      await secrets.create({
        scopeId: dev.scopeId,
        key: "github",
        description: "",
        agentIds: [dev.id],
      })
    )._unsafeUnwrap();

    expect(
      (
        await secrets.resolve(dev.id, { GH_TOKEN: "github" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NO_VALUE", data: { key: "github" } });
    await secrets.setValue(secret.id, "ghp_secret");
    expect(
      (await secrets.resolve(dev.id, { GH_TOKEN: "github" }))._unsafeUnwrap(),
    ).toEqual({ GH_TOKEN: "ghp_secret" });
    expect(
      (
        await secrets.resolve(other.id, { GH_TOKEN: "github" })
      )._unsafeUnwrapErr().type,
    ).toBe("NOT_GRANTED");
    expect(
      (await secrets.resolve(dev.id, { X: "missing" }))._unsafeUnwrapErr().type,
    ).toBe("SECRET_NOT_FOUND");
    expect(
      (await secrets.resolve(dev.id, { "1X": "github" }))._unsafeUnwrapErr()
        .type,
    ).toBe("INVALID_ENV_NAME");

    await secrets.revoke(secret.id, dev.id);
    expect(
      (await secrets.resolve(dev.id, { GH_TOKEN: "github" }))._unsafeUnwrapErr()
        .type,
    ).toBe("NOT_GRANTED");
    await secrets.grant(secret.id, dev.id);
    await secrets.deleteValue(secret.id);
    expect(
      (await secrets.resolve(dev.id, { GH_TOKEN: "github" }))._unsafeUnwrapErr()
        .type,
    ).toBe("NO_VALUE");
  });

  it("declares a secret again without duplicates and adds grants", async () => {
    const { secrets } = getContainer().cradle;
    const lead = await newAgent("Lead");
    const dev = await newAgent("Dev");

    await secrets.declare({
      scopeId: lead.scopeId,
      key: "npm",
      description: "npm",
      agentIds: [lead.id],
    });
    const again = (
      await secrets.declare({
        scopeId: lead.scopeId,
        key: "npm",
        description: undefined,
        agentIds: [lead.id, dev.id],
      })
    )._unsafeUnwrap();

    expect(again.description).toBe("npm");
    expect(again.agentAddresses).toEqual(
      [dev.address, lead.address].toSorted(),
    );
    expect(await secrets.list()).toHaveLength(1);
    expect((await secrets.listForAgent(dev.id)).map((s) => s.key)).toEqual([
      "npm",
    ]);
  });

  it("loads stored values for redaction and rejects another key", async () => {
    const { secrets, database } = getContainer().cradle;
    const secret = (
      await secrets.create({
        scopeId: (await getContainer().cradle.scopes.first()).id,
        key: "github",
        description: "",
        agentIds: [],
      })
    )._unsafeUnwrap();
    await secrets.setValue(secret.id, "ghp_secret");

    const fresh = new SecretService({
      database,
      secretCipher: getContainer().cradle.secretCipher,
      scopes: getContainer().cradle.scopes,
    });
    await fresh.loadRedactions();
    expect(fresh.redactor.redact("ghp_secret")).toBe("[secret github]");

    const wrongKey = new SecretService({
      database,
      secretCipher: new CredentialCipher(Buffer.alloc(32, 9), "agent-secrets"),
      scopes: getContainer().cradle.scopes,
    });
    await expect(wrongKey.loadRedactions()).rejects.toThrow(
      /SECRETS_ENCRYPTION_KEY/,
    );
  });

  describe("scopes", () => {
    it("resolves and lists only the local secret when keys match", async () => {
      const { secrets, scopes } = getContainer().cradle;
      const root = await scopes.first();
      const web = await newScope("Web");
      const dev = await newAgent("Dev", web.id);
      const outer = (
        await secrets.create({
          key: "github",
          scopeId: root.id,
          description: "",
          agentIds: [],
        })
      )._unsafeUnwrap();
      await secrets.setValue(outer.id, "root-token");
      expect(outer.scopeId).toBe(root.id);
      const inner = (
        await secrets.create({
          scopeId: web.id,
          key: "github",
          description: "",
          agentIds: [dev.id],
        })
      )._unsafeUnwrap();
      await secrets.setValue(inner.id, "web-token");

      expect(
        (
          await secrets.create({
            scopeId: web.id,
            key: "github",
            description: "",
            agentIds: [],
          })
        )._unsafeUnwrapErr().type,
      ).toBe("KEY_TAKEN");
      expect(
        (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrap(),
      ).toEqual({ T: "web-token" });
      expect(
        (await secrets.listForAgent(dev.id)).map((secret) => secret.id),
      ).toEqual([inner.id]);
      expect((await secrets.find(web.id, "github"))._unsafeUnwrap().id).toBe(
        inner.id,
      );
      expect((await secrets.find(root.id, "github"))._unsafeUnwrap().id).toBe(
        outer.id,
      );

      await secrets.revoke(inner.id, dev.id);
      expect(
        (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrapErr(),
      ).toEqual({ type: "NOT_GRANTED", data: { key: "github" } });
    });

    it("grants only to agents in the secret's scope, and ignores grants it cannot see", async () => {
      const { secrets, database } = getContainer().cradle;
      const web = await newScope("Web");
      const api = await newScope("Api");
      const webDev = await newAgent("WebDev", web.id);
      const apiDev = await newAgent("ApiDev", api.id);
      expect(
        (
          await secrets.create({
            scopeId: web.id,
            key: "npm",
            description: "",
            agentIds: [apiDev.id],
          })
        )._unsafeUnwrapErr().type,
      ).toBe("AGENT_OUTSIDE_SCOPE");
      const npm = (
        await secrets.create({
          scopeId: web.id,
          key: "npm",
          description: "",
          agentIds: [webDev.id],
        })
      )._unsafeUnwrap();
      await secrets.setValue(npm.id, "npm-token");
      expect(
        (await secrets.grant(npm.id, apiDev.id))._unsafeUnwrapErr().type,
      ).toBe("AGENT_OUTSIDE_SCOPE");
      expect(
        (
          await secrets.update(npm.id, { grant: [apiDev.id] })
        )._unsafeUnwrapErr().type,
      ).toBe("AGENT_OUTSIDE_SCOPE");

      await database
        .insert(secretAgentTable)
        .values({ secretId: npm.id, agentId: apiDev.id });
      expect(
        (await secrets.resolve(apiDev.id, { T: "npm" }))._unsafeUnwrapErr(),
      ).toEqual({ type: "SECRET_NOT_FOUND", data: { key: "npm" } });
      expect(await secrets.listForAgent(apiDev.id)).toEqual([]);
    });

    it("moves a secret and removes the grants outside the new scope", async () => {
      const { secrets, triggers } = getContainer().cradle;
      const web = await newScope("Web");
      const api = await newScope("Api");
      const apiDev = await newAgent("ApiDev", api.id);
      const github = (
        await secrets.create({
          key: "github",
          description: "",
          scopeId: api.id,
          agentIds: [apiDev.id],
        })
      )._unsafeUnwrap();
      (
        await triggers.create(
          {
            scopeId: api.id,
            name: "api-check",
            kind: "schedule",
            schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
            webhook: null,
            targetIds: [apiDev.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
            allowedHosts: [],
            secretKeys: ["github"],
          },
          { type: "user", userId: "user-1", name: "Ann" },
        )
      )._unsafeUnwrap();
      const taken = await newScope("Taken");
      await secrets.create({
        scopeId: taken.id,
        key: "github",
        description: "",
        agentIds: [],
      });

      expect(
        (await secrets.move(github.id, taken.id))._unsafeUnwrapErr().type,
      ).toBe("KEY_TAKEN");
      const moved = (await secrets.move(github.id, web.id))._unsafeUnwrap();
      expect(moved.scopeId).toBe(web.id);
      expect(moved.agentIds).toEqual([]);
      expect(moved.triggerNames).toEqual([]);
    });
  });
});
