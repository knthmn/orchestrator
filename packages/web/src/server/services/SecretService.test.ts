import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { secretTable } from "@/server/database/secret.schema";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { SecretService } from "@/server/services/SecretService";
import { useTestDependencies } from "@/server/testUtils";

const agentInput = {
  role: "",
  instructions: "",
  tier: "medium",
} as const;

describe("SecretService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  beforeEach(async () => {
    await nukeAppState();
  });

  async function newAgent(name: string) {
    const [row] = await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        slug: name.toLowerCase(),
        name,
        deskSessionId: randomUUID(),
        scopeId: (await getContainer().cradle.scopes.root()).id,
        ...agentInput,
      })
      .returning();
    if (row === undefined) throw new Error("No agent");
    return row;
  }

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
      agentSlugs: ["dev"],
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

    expect(granted._unsafeUnwrap().agentSlugs).toEqual(["dev", "lead"]);
    expect(revoked._unsafeUnwrap().agentSlugs).toEqual(["lead"]);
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
    expect(again.agentSlugs).toEqual(["dev", "lead"]);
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
    });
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
