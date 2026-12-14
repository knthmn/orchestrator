import { describe, expect, it } from "vite-plus/test";

import { filterSecrets } from "./filterSecrets";

const scopes = [
  { id: "root", parentId: null, slug: "organization" },
  { id: "child", parentId: "root", slug: "web" },
  { id: "other", parentId: null, slug: "other" },
];
const secrets = [
  { key: "zulu", description: "Web token", scopeId: "child", valueSetAt: null },
  {
    key: "alpha",
    description: "Root token",
    scopeId: "root",
    valueSetAt: new Date(),
  },
  {
    key: "beta",
    description: "Other token",
    scopeId: "other",
    valueSetAt: null,
  },
];

describe("filterSecrets", () => {
  it("includes descendant scopes and sorts keys", () => {
    expect(
      filterSecrets(secrets, scopes, { scope: ["organization"] }).map(
        (secret) => secret.key,
      ),
    ).toEqual(["alpha", "zulu"]);
  });
  it("combines search, scope and needs value", () => {
    expect(
      filterSecrets(secrets, scopes, {
        scope: ["organization"],
        q: " TOKEN ",
        needsValue: true,
      }).map((secret) => secret.key),
    ).toEqual(["zulu"]);
    expect(
      filterSecrets(secrets, scopes, { q: "ALPHA" }).map(
        (secret) => secret.key,
      ),
    ).toEqual(["alpha"]);
  });
  it("combines several scopes", () => {
    expect(
      filterSecrets(secrets, scopes, { scope: ["web", "other"] }).map(
        (secret) => secret.key,
      ),
    ).toEqual(["beta", "zulu"]);
  });
  it("does not show secrets for an unknown scope", () => {
    expect(filterSecrets(secrets, scopes, { scope: ["missing"] })).toEqual([]);
  });
});
