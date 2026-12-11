import { describe, expect, it } from "vite-plus/test";

import type { SecretGrantDto } from "@/definitions/secret.defn";

import { cascadingGrants, unsupportedGrants } from "./secretGrants";

function grant(
  id: string,
  agentId: string,
  issuer: string | null = null,
): SecretGrantDto {
  return {
    id,
    agentId,
    grantedByAgentId: issuer,
    grantedByUserId: null,
    grantedByName: issuer,
    delegated: issuer !== null,
    grantedAt: null,
  };
}

describe("secret grant dependencies", () => {
  it("removes a recursive chain but keeps an independently granted recipient and its downstream grants", () => {
    const grants = [
      grant("root", "a"),
      grant("b", "b", "a"),
      grant("c", "c", "b"),
      grant("direct", "c"),
      grant("d", "d", "c"),
    ];
    expect(cascadingGrants(grants, ["a"]).map((row) => row.id)).toEqual([
      "b",
      "c",
    ]);
  });

  it("does not let cycles preserve access after their source is removed", () => {
    const grants = [
      grant("root", "a"),
      grant("b", "b", "a"),
      grant("cycle", "a", "b"),
    ];
    expect(cascadingGrants(grants, ["a"]).map((row) => row.id)).toEqual(["b"]);
    expect(unsupportedGrants(grants.slice(1)).map((row) => row.id)).toEqual([
      "b",
      "cycle",
    ]);
  });

  it("keeps a chain anchored by another independent source", () => {
    const grants = [
      grant("root", "a"),
      grant("b", "b", "a"),
      grant("other", "b"),
      grant("c", "c", "b"),
    ];
    expect(cascadingGrants(grants, ["a"]).map((row) => row.id)).toEqual(["b"]);
  });
});
