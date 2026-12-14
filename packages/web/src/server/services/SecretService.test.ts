import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import {
  secretAgentTable,
  secretReachChangeTable,
  secretTable,
} from "@/server/database/secret.schema";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { SecretService } from "@/server/services/SecretService";
import { useTestDependencies } from "@/server/testUtils";

const agentInput = {
  role: "",
  instructions: "",
} as const;

describe("SecretService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(async () => {
    await nukeAppState();
  });

  async function newScope(name: string, parentId?: string) {
    const { scopes } = getContainer().cradle;
    return (
      await scopes.create({
        parentId: parentId ?? (await scopes.root()).id,
        name,
      })
    )._unsafeUnwrap();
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
        scopeId: scopeId ?? (await getContainer().cradle.scopes.root()).id,
        ...agentInput,
      })
      .returning();
    if (row === undefined) throw new Error("No agent");
    return row;
  }

  it("passes on exact inherited grants and preserves independent sources through recursive revocation", async () => {
    const { secrets, database } = getContainer().cradle;
    const root = await newAgent("Root");
    const project = await newScope("Project");
    const child = await newScope("Child", project.id);
    const manager = await newAgent("Manager", project.id);
    const deputy = await newAgent("Deputy", child.id);
    const worker = await newAgent("Worker", child.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, deputy.id));
    const secret = (
      await secrets.create({
        key: "token",
        description: "",
        includeChildScopes: true,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    expect(
      (
        await secrets.grant(secret.id, deputy.id, { agentId: manager.id })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await secrets.grant(secret.id, worker.id, { agentId: deputy.id })
      ).isOk(),
    ).toBe(true);
    await secrets.grant(secret.id, worker.id);
    const revoked = (
      await secrets.revoke(secret.id, manager.id, { agentId: root.id })
    ).isErr();
    expect(revoked).toBe(true);
    const after = (await secrets.revoke(secret.id, manager.id))._unsafeUnwrap();
    expect(after.agentIds).toEqual([worker.id]);
    expect(after.grants).toHaveLength(1);
    expect(after.grants[0]?.delegated).toBe(false);
  });

  it("requires the exact inherited grant and confines delegation to the manager's tree", async () => {
    const { secrets, database } = getContainer().cradle;
    const project = await newScope("Project");
    const other = await newScope("Other");
    const manager = await newAgent("Manager", project.id);
    const worker = await newAgent("Worker", project.id);
    const outsider = await newAgent("Outsider", other.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const inherited = (
      await secrets.create({
        includeChildScopes: true,
        key: "token",
        description: "",
        agentIds: [],
      })
    )._unsafeUnwrap();
    await secrets.create({
      scopeId: project.id,
      key: "token",
      description: "",
      agentIds: [manager.id],
    });
    expect(
      (
        await secrets.grant(inherited.id, worker.id, { agentId: manager.id })
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_FORBIDDEN");
    await secrets.grant(inherited.id, manager.id);
    expect(
      (
        await secrets.grant(inherited.id, outsider.id, { agentId: manager.id })
      )._unsafeUnwrapErr().type,
    ).toBe("GRANT_FORBIDDEN");
    const passed = (
      await secrets.grant(inherited.id, worker.id, { agentId: manager.id })
    )._unsafeUnwrap();
    expect(
      passed.grants.find((grant) => grant.agentId === worker.id),
    ).toMatchObject({
      grantedByAgentId: manager.id,
      grantedByName: "Manager",
      delegated: true,
    });
  });

  it("prunes passed-on grants after moving the secret out of the issuer's reach", async () => {
    const { secrets, database } = getContainer().cradle;
    const project = await newScope("Project");
    const child = await newScope("Child", project.id);
    const manager = await newAgent("Manager", project.id);
    const worker = await newAgent("Worker", child.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const secret = (
      await secrets.create({
        key: "token",
        description: "",
        includeChildScopes: true,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    const moved = (await secrets.move(secret.id, child.id))._unsafeUnwrap();
    expect(moved.agentIds).toEqual([]);
    expect(moved.grants).toEqual([]);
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
        includeChildScopes: true,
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

  it("prunes downstream grants when the issuing agent moves out of reach", async () => {
    const { secrets, database } = getContainer().cradle;
    const project = await newScope("Project");
    const child = await newScope("Child", project.id);
    const sibling = await newScope("Sibling");
    const manager = await newAgent("Manager", child.id);
    const worker = await newAgent("Worker", child.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const secret = (
      await secrets.create({
        scopeId: child.id,
        key: "token",
        description: "",
        includeChildScopes: true,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    const inheritedSecret = (
      await secrets.create({
        scopeId: project.id,
        key: "shared",
        description: "",
        includeChildScopes: true,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    await secrets.grant(inheritedSecret.id, worker.id, { agentId: manager.id });
    await database.transaction(async (tx) => {
      await tx
        .update(agentTable)
        .set({ scopeId: sibling.id })
        .where(eq(agentTable.id, manager.id));
      await secrets.pruneAgentGrants(
        tx,
        manager.id,
        await getContainer().cradle.scopes.ancestorIds(sibling.id),
      );
    });
    expect(
      (await secrets.get(inheritedSecret.id))._unsafeUnwrap().agentIds,
    ).toEqual([]);
    expect((await secrets.get(secret.id))._unsafeUnwrap().agentIds).toEqual([
      worker.id,
    ]);
  });

  it("promotes delegated grants to independent grants when regranted with own-scope authority", async () => {
    const { secrets, database } = getContainer().cradle;
    const project = await newScope("Project");
    const manager = await newAgent("Manager", project.id);
    const worker = await newAgent("Worker", project.id);
    const deputy = await newAgent("Deputy", project.id);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const secret = (
      await secrets.create({
        key: "token",
        description: "",
        includeChildScopes: true,
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    await secrets.grant(secret.id, deputy.id, { agentId: manager.id });
    await secrets.move(secret.id, project.id);
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    await secrets.declare({
      scopeId: project.id,
      key: "token",
      description: undefined,
      agentIds: [deputy.id],
      granter: { agentId: manager.id },
    });
    const revoked = (
      await secrets.revoke(secret.id, manager.id)
    )._unsafeUnwrap();
    expect(revoked.agentIds.toSorted()).toEqual(
      [worker.id, deputy.id].toSorted(),
    );
    expect(revoked.grants.every((grant) => !grant.delegated)).toBe(true);
    await secrets.move(
      secret.id,
      (await getContainer().cradle.scopes.root()).id,
    );
    await secrets.grant(secret.id, manager.id);
    await secrets.grant(secret.id, worker.id, { agentId: manager.id });
    expect(
      (await secrets.revoke(secret.id, manager.id))
        ._unsafeUnwrap()
        .agentIds.toSorted(),
    ).toEqual([worker.id, deputy.id].toSorted());
  });

  it("deduplicates recipients in updates and repeated declarations", async () => {
    const { secrets } = getContainer().cradle;
    const worker = await newAgent("Worker");
    const secret = (
      await secrets.create({ key: "token", description: "", agentIds: [] })
    )._unsafeUnwrap();
    const updated = (
      await secrets.update(secret.id, { grant: [worker.id, worker.id] })
    )._unsafeUnwrap();
    expect(updated.grants).toHaveLength(1);
    const declared = (
      await secrets.declare({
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
        await secrets.create({ key: "github", description: "", agentIds: [] })
      )._unsafeUnwrapErr().type,
    ).toBe("KEY_TAKEN");
  });

  it("changes only the grants it is given", async () => {
    const { secrets } = getContainer().cradle;
    const lead = await newAgent("Lead");
    const dev = await newAgent("Dev");
    const created = (
      await secrets.create({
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
      key: "npm",
      description: "npm",
      agentIds: [lead.id],
    });
    const again = (
      await secrets.declare({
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
      await secrets.create({ key: "github", description: "", agentIds: [] })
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

  it("requires a current preview and removes only the named secret's ineligible grants", async () => {
    const { secrets, scopes, triggers, database } = getContainer().cradle;
    const owner = await scopes.root();
    const build = await newScope("Build");
    const research = await newScope("Research");
    const docs = await newScope("Docs", build.id);
    const local = await newAgent("Local");
    const worker = await newAgent("Worker", build.id);
    const reviewer = await newAgent("Reviewer", research.id);
    const reader = await newAgent("Reader", docs.id);
    const secret = (
      await secrets.create({
        scopeId: owner.id,
        key: "shared",
        description: "",
        agentIds: [local.id, worker.id],
        includeChildScopes: true,
      })
    )._unsafeUnwrap();
    await secrets.setValue(secret.id, "product-test-value");
    expect(
      (
        await secrets.resolve(reviewer.id, { VALUE: "shared" })
      )._unsafeUnwrapErr().type,
    ).toBe("NOT_GRANTED");
    const other = (
      await secrets.create({
        scopeId: research.id,
        key: "shared",
        description: "",
        agentIds: [reviewer.id],
      })
    )._unsafeUnwrap();
    expect(other.includeChildScopes).toBe(false);
    await secrets.setValue(other.id, "research-test-value");
    const actor = { userId: "tester", name: "Operator" };
    const trigger = (
      await triggers.create(
        {
          scopeId: docs.id,
          name: "docs-job",
          kind: "schedule",
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          webhook: null,
          targetIds: [reader.id],
          message: null,
          handler: "function handle() { return { messages: [] }; }",
          allowedHosts: [],
          secretKeys: ["shared"],
        },
        { type: "user", ...actor },
      )
    )._unsafeUnwrap();
    expect((await secrets.resolveForTrigger(trigger.id)).secrets).toEqual({
      shared: "product-test-value",
    });
    const input = { secretId: secret.id, includeChildScopes: false };
    const first = (await secrets.previewReach(input))._unsafeUnwrap();
    expect(first.lostAgentIds).toEqual([worker.id]);
    expect(first.lostTriggers).toEqual([
      { id: trigger.id, name: trigger.name, scopeId: docs.id },
    ]);
    expect(first.retainedAgentIds).toEqual([local.id]);
    expect(first.shadowedScopeIds).toContain(research.id);
    await secrets.grant(secret.id, reader.id);
    expect(
      (
        await secrets.update(
          secret.id,
          { ...input, previewToken: first.previewToken },
          actor,
        )
      )._unsafeUnwrapErr().type,
    ).toBe("STALE_PREVIEW");
    const preview = (await secrets.previewReach(input))._unsafeUnwrap();
    const narrowed = (
      await secrets.update(
        secret.id,
        { ...input, previewToken: preview.previewToken },
        actor,
      )
    )._unsafeUnwrap();
    expect(narrowed.agentIds).toEqual([local.id]);
    expect(narrowed.reachChangedBy).toBe("Operator");
    expect(narrowed.reachChangedAt).toBeInstanceOf(Date);
    expect(narrowed.triggerNames).toEqual([]);
    expect((await secrets.resolveForTrigger(trigger.id)).secrets).toEqual({});
    expect(
      (await secrets.resolve(worker.id, { VALUE: "shared" }))._unsafeUnwrapErr()
        .type,
    ).toBe("NOT_GRANTED");
    expect(
      (await secrets.grant(secret.id, worker.id))._unsafeUnwrapErr().type,
    ).toBe("AGENT_OUTSIDE_SCOPE");
    expect(
      (await secrets.resolve(reviewer.id, { VALUE: "shared" }))._unsafeUnwrap(),
    ).toEqual({ VALUE: "research-test-value" });
    const wide = (
      await secrets.previewReach({ ...input, includeChildScopes: true })
    )._unsafeUnwrap();
    const widened = (
      await secrets.update(
        secret.id,
        { includeChildScopes: true, previewToken: wide.previewToken },
        actor,
      )
    )._unsafeUnwrap();
    expect(widened.agentIds).toEqual([local.id]);
    expect(widened.triggerNames).toEqual([]);
    const history = await database
      .select()
      .from(secretReachChangeTable)
      .where(eq(secretReachChangeTable.secretId, secret.id));
    expect(history).toHaveLength(2);
    expect(new Set(history.map((entry) => entry.includeChildScopes))).toEqual(
      new Set([false, true]),
    );
    expect(JSON.stringify(history)).not.toContain("product-test-value");
  });

  it("rejects stale rows and never resolves past a blocked nearer key", async () => {
    const { secrets, database } = getContainer().cradle;
    const mid = await newScope("Middle");
    const leaf = await newScope("Leaf", mid.id);
    const agent = await newAgent("Nested", leaf.id);
    const broad = (
      await secrets.create({
        key: "key",
        description: "",
        agentIds: [agent.id],
        includeChildScopes: true,
      })
    )._unsafeUnwrap();
    const local = (
      await secrets.create({
        scopeId: mid.id,
        key: "key",
        description: "",
        agentIds: [],
      })
    )._unsafeUnwrap();
    await secrets.setValue(broad.id, "broad-test-value");
    await secrets.setValue(local.id, "middle-test-value");
    await database
      .insert(secretAgentTable)
      .values({ secretId: local.id, agentId: agent.id });
    expect((await secrets.nearest(leaf.id, "key")).isErr()).toBe(true);
    expect(
      (await secrets.resolve(agent.id, { VALUE: "key" }))._unsafeUnwrapErr()
        .type,
    ).toBe("NOT_GRANTED");
    expect(await secrets.listForAgent(agent.id)).toMatchObject([
      { id: broad.id, shadowed: true },
    ]);
    const preview = (
      await secrets.previewReach({
        secretId: local.id,
        includeChildScopes: true,
      })
    )._unsafeUnwrap();
    expect(preview.lostAgentIds).toEqual([agent.id]);
    const widened = (
      await secrets.update(
        local.id,
        { includeChildScopes: true, previewToken: preview.previewToken },
        { userId: "tester", name: "Operator" },
      )
    )._unsafeUnwrap();
    expect(widened.agentIds).toEqual([]);
  });

  it("requires a fresh same-key creation preview, including descendants blocked by a local-only secret", async () => {
    const { secrets } = getContainer().cradle;
    const mid = await newScope("Team");
    const child = await newScope("Child", mid.id);
    const dev = await newAgent("Dev", child.id);
    const inherited = (
      await secrets.create({
        key: "example",
        description: "",
        agentIds: [],
        includeChildScopes: true,
      })
    )._unsafeUnwrap();
    const proposed = {
      scopeId: mid.id,
      key: "example",
      includeChildScopes: false,
      agentIds: [],
    };
    const first = (await secrets.previewCreate(proposed))._unsafeUnwrap();
    expect(first.displacedAgentIds).toEqual([]);
    await secrets.grant(inherited.id, dev.id);
    const input = {
      ...proposed,
      description: "",
      granter: { userId: "tester", name: "Operator" },
    };
    expect((await secrets.create(input))._unsafeUnwrapErr().type).toBe(
      "STALE_PREVIEW",
    );
    expect(
      (
        await secrets.create({ ...input, previewToken: first.previewToken })
      )._unsafeUnwrapErr().type,
    ).toBe("STALE_PREVIEW");
    const latest = (await secrets.previewCreate(proposed))._unsafeUnwrap();
    expect(latest.displacedAgentIds).toEqual([dev.id]);
    expect(
      (
        await secrets.create({ ...input, previewToken: latest.previewToken })
      ).isOk(),
    ).toBe(true);
    expect((await secrets.get(inherited.id))._unsafeUnwrap().agentIds).toEqual([
      dev.id,
    ]);
  });

  it("preserves inherited legacy roots on introduction and prunes unsupported paths when narrowed", async () => {
    const { database, scopes, secrets } = getContainer().cradle;
    const root = await scopes.root(),
      project = await newScope("Team");
    const issuer = await newAgent("Issuer", project.id),
      retained = await newAgent("Retained"),
      dependent = await newAgent("Dependent");
    const id = randomUUID();
    await database
      .insert(secretTable)
      .values({ id, scopeId: root.id, key: "legacy", description: "" });
    await database.insert(secretAgentTable).values([
      { secretId: id, agentId: issuer.id },
      { secretId: id, agentId: retained.id },
      {
        secretId: id,
        agentId: retained.id,
        grantedByAgentId: issuer.id,
        delegated: true,
      },
      {
        secretId: id,
        agentId: dependent.id,
        grantedByAgentId: issuer.id,
        delegated: true,
      },
    ]);
    const legacy = (await secrets.get(id))._unsafeUnwrap();
    expect(legacy.includeChildScopes).toBe(true);
    expect(legacy.grants).toHaveLength(4);
    const input = { secretId: id, includeChildScopes: false };
    const preview = (await secrets.previewReach(input))._unsafeUnwrap();
    expect(new Set(preview.lostAgentIds)).toEqual(
      new Set([issuer.id, dependent.id]),
    );
    expect(preview.retainedAgentIds).toEqual([retained.id]);
    const narrowed = (
      await secrets.update(
        id,
        { ...input, previewToken: preview.previewToken },
        { userId: "tester", name: "Operator" },
      )
    )._unsafeUnwrap();
    expect(narrowed.grants).toEqual(
      legacy.grants.filter((g) => g.agentId === retained.id && !g.delegated),
    );
  });

  it.each(["grant", "update"] as const)(
    "rechecks the recipient after a concurrent agent move without deadlocking %s",
    async (method) => {
      const { secrets, database, scopes } = getContainer().cradle;
      const root = await scopes.root();
      const destination = await newScope("Destination");
      const agent = await newAgent("Moving");
      const secret = (
        await secrets.create({
          key: "local",
          description: "",
          agentIds: [agent.id],
        })
      )._unsafeUnwrap();
      const { pending } = await database.transaction(async (tx) => {
        await tx
          .update(agentTable)
          .set({ scopeId: destination.id })
          .where(eq(agentTable.id, agent.id));
        const active = await tx.execute<{ pid: number }>(
          sql`SELECT pg_backend_pid() AS pid`,
        );
        const pid = active.rows[0]?.pid;
        if (pid === undefined) throw new Error("No backend pid");
        const pending =
          method === "grant"
            ? secrets.grant(secret.id, agent.id)
            : secrets.update(secret.id, { grant: [agent.id] });
        await expect
          .poll(
            async () => {
              const blocked = await database.execute(
                sql`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND ${pid} = ANY(pg_blocking_pids(pid))`,
              );
              return blocked.rows.length;
            },
            { timeout: 5000, interval: 20 },
          )
          .toBeGreaterThan(0);
        await secrets.pruneAgentGrants(tx, agent.id, [destination.id, root.id]);
        return { pending };
      });
      expect((await pending)._unsafeUnwrapErr().type).toBe(
        "AGENT_OUTSIDE_SCOPE",
      );
      expect((await secrets.get(secret.id))._unsafeUnwrap().agentIds).toEqual(
        [],
      );
    },
  );

  it("serializes concurrent same-key creations from one previewed state", async () => {
    const { secrets } = getContainer().cradle;
    const parent = await newScope("Product");
    const child = await newScope("Build", parent.id);
    const granter = { userId: "tester", name: "Operator" };
    const inputs = await Promise.all(
      [parent.id, child.id].map(async (scopeId) => {
        const input = {
          scopeId,
          key: "example",
          agentIds: [],
          includeChildScopes: false,
        };
        const preview = (await secrets.previewCreate(input))._unsafeUnwrap();
        return {
          ...input,
          previewToken: preview.previewToken,
          description: "",
          granter,
        };
      }),
    );
    const results = await Promise.all(
      inputs.map((input) => secrets.create(input)),
    );
    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(
      results
        .filter((result) => result.isErr())
        .map((result) => result.error.type),
    ).toEqual(["STALE_PREVIEW"]);
    const stale = inputs[results.findIndex((result) => result.isErr())];
    if (!stale) throw new Error("No conflicting writer");
    expect(
      (
        await secrets.create({ ...stale, previewToken: undefined })
      )._unsafeUnwrapErr().type,
    ).toBe("STALE_PREVIEW");
    const fresh = (await secrets.previewCreate(stale))._unsafeUnwrap();
    expect(
      (
        await secrets.create({ ...stale, previewToken: fresh.previewToken })
      ).isOk(),
    ).toBe(true);
  });

  describe("scopes", () => {
    it("uses the nearest secret with a key and does not fall back to a shadowed one", async () => {
      const { secrets, scopes } = getContainer().cradle;
      const root = await scopes.root();
      const web = await newScope("Web");
      const dev = await newAgent("Dev", web.id);
      const outer = (
        await secrets.create({
          key: "github",
          includeChildScopes: true,
          description: "",
          agentIds: [dev.id],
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
        (await secrets.listForAgent(dev.id)).map((secret) => [
          secret.id,
          secret.shadowed,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [outer.id, true],
          [inner.id, false],
        ]),
      );
      expect((await secrets.nearest(web.id, "github"))._unsafeUnwrap().id).toBe(
        inner.id,
      );
      expect(
        (await secrets.nearest(root.id, "github"))._unsafeUnwrap().id,
      ).toBe(outer.id);

      await secrets.revoke(inner.id, dev.id);
      expect(
        (await secrets.resolve(dev.id, { T: "github" }))._unsafeUnwrapErr(),
      ).toEqual({ type: "NOT_GRANTED", data: { key: "github" } });
    });

    it("grants only to agents in the secret's scope or below, and ignores grants it cannot see", async () => {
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
      const webDev = await newAgent("WebDev", web.id);
      const apiDev = await newAgent("ApiDev", api.id);
      const github = (
        await secrets.create({
          key: "github",
          description: "",
          includeChildScopes: true,
          agentIds: [webDev.id, apiDev.id],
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
      await secrets.create({
        scopeId: api.id,
        key: "github",
        description: "",
        agentIds: [],
      });

      expect(
        (await secrets.move(github.id, api.id))._unsafeUnwrapErr().type,
      ).toBe("KEY_TAKEN");
      const moved = (await secrets.move(github.id, web.id))._unsafeUnwrap();
      expect(moved.scopeId).toBe(web.id);
      expect(moved.agentIds).toEqual([webDev.id]);
      expect(moved.triggerNames).toEqual([]);
    });
  });
});
