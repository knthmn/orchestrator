import { describe, expect, it } from "vite-plus/test";

import { filterSecrets } from "./filterSecrets";

const grant = (kind: "scope" | "agent", id: string) => ({
  id: `${kind}-${id}`,
  recipient: { kind, id, name: id },
  agentCount: null,
  isWebhook: false,
  grantedBy: null,
  grantedAt: new Date(),
});
const secrets = [
  {
    key: "zulu",
    description: "Web token",
    grants: [grant("scope", "web")],
    valueSetAt: null,
  },
  {
    key: "alpha",
    description: "Agent token",
    grants: [grant("agent", "dev")],
    valueSetAt: new Date(),
  },
  { key: "beta", description: "Unused token", grants: [], valueSetAt: null },
];

describe("filterSecrets", () => {
  it("keeps secrets granted to a chosen scope or agent and sorts keys", () => {
    expect(
      filterSecrets(secrets, { scopeIds: new Set(["web"]) }).map(
        (secret) => secret.key,
      ),
    ).toEqual(["zulu"]);
    expect(
      filterSecrets(secrets, {
        scopeIds: new Set(["web"]),
        agentIds: new Set(["dev"]),
      }).map((secret) => secret.key),
    ).toEqual(["alpha", "zulu"]);
    expect(filterSecrets(secrets, {}).map((secret) => secret.key)).toEqual([
      "alpha",
      "beta",
      "zulu",
    ]);
  });

  it("combines search and needs value", () => {
    expect(
      filterSecrets(secrets, { q: " TOKEN ", needsValue: true }).map(
        (secret) => secret.key,
      ),
    ).toEqual(["beta", "zulu"]);
    expect(
      filterSecrets(secrets, { q: "ALPHA" }).map((secret) => secret.key),
    ).toEqual(["alpha"]);
  });

  it("shows nothing for an unknown recipient", () => {
    expect(filterSecrets(secrets, { scopeIds: new Set(["missing"]) })).toEqual(
      [],
    );
  });
});
