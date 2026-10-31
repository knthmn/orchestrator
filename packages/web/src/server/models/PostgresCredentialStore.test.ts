import type { Credential } from "@earendil-works/pi-ai";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import {
  modelConnectionTable,
  modelCredentialTable,
} from "@/server/database/models.schema";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import { useTestDependencies } from "@/server/testUtils";

const ID: ModelConnectionId = "conn-aaaaaaaaaaaa";
const SECRET = "a-test-secret-that-is-long-enough-0123";

const oauth = (access: string): Credential => ({
  type: "oauth",
  access,
  refresh: "refresh-token",
  expires: 1,
});

describe("PostgresCredentialStore", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  const database = () => getContainer().resolve("database");
  const store = (secret = SECRET) =>
    new PostgresCredentialStore(database(), new CredentialCipher(secret));

  beforeEach(async () => {
    await nukeAppState();
    await database()
      .insert(modelConnectionTable)
      .values({ id: ID, kind: "anthropic", name: "Work" });
  });

  it("stores, lists and deletes a credential", async () => {
    await store().modify(ID, () => Promise.resolve(oauth("access-1")));

    expect(await store().read(ID)).toEqual(oauth("access-1"));
    expect(await store().list()).toEqual([{ providerId: ID, type: "oauth" }]);

    await store().delete(ID);

    expect(await store().read(ID)).toBeUndefined();
    expect(await store().list()).toEqual([]);
  });

  it("keeps the credential when modify returns undefined", async () => {
    await store().modify(ID, () => Promise.resolve(oauth("access-1")));

    const result = await store().modify(ID, () => Promise.resolve(undefined));

    expect(result).toEqual(oauth("access-1"));
    expect(await store().read(ID)).toEqual(oauth("access-1"));
  });

  it("does not store the token in plain text", async () => {
    await store().modify(ID, () => Promise.resolve(oauth("plain-access")));

    const [row] = await database()
      .select()
      .from(modelCredentialTable)
      .where(eq(modelCredentialTable.connectionId, ID));

    expect(row?.secret).not.toContain("plain-access");
    expect(row?.secret).not.toContain("refresh-token");
  });

  it("runs concurrent modify calls one after another", async () => {
    await store().modify(ID, () => Promise.resolve(oauth("0")));
    const increment = (current: Credential | undefined) =>
      new Promise<Credential>((resolve) => {
        const count = Number(current?.type === "oauth" ? current.access : 0);
        setTimeout(() => {
          resolve(oauth(String(count + 1)));
        }, 20);
      });

    await Promise.all(
      Array.from({ length: 5 }, () => store().modify(ID, increment)),
    );

    expect(await store().read(ID)).toEqual(oauth("5"));
  });

  it("reports a credential that another secret encrypted as unreadable", async () => {
    await store("another-secret-that-is-long-enough-0123").modify(ID, () =>
      Promise.resolve(oauth("access-1")),
    );

    expect(await store().read(ID)).toBeUndefined();
    expect(await store().unreadable()).toEqual(new Set([ID]));
  });

  it("removes the credential with its connection", async () => {
    await store().modify(ID, () => Promise.resolve(oauth("access-1")));

    await database()
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, ID));

    expect(await store().list()).toEqual([]);
  });
});
