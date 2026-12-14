import { describe, expect, it } from "vite-plus/test";

import {
  draftSecretReach,
  indexDraftScopes,
  indexDraftSecrets,
} from "./draftSecretReach";

const scope = (id: string, parentId: string | null) => ({
  id,
  parentId,
  slug: id,
  name: id,
});
const secret = (scopeId: string, includeChildScopes = true) => ({
  scopeId,
  key: "publish",
  includeChildScopes,
  triggerNames: [],
});
const scopes = indexDraftScopes([
  scope("Root", null),
  scope("Zeta", "Owner"),
  scope("Beta", "Alpha"),
  scope("Owner", "Root"),
  scope("Alpha", "Owner"),
  scope("Sibling", "Root"),
]);

describe("draft secret reach", () => {
  it("walks only the owner's subtree in sibling name order and carries shadowing through descendants", () => {
    const parent = secret("Root");
    const byKey = indexDraftSecrets([
      parent,
      secret("Alpha", false),
      { ...secret("Zeta"), key: "other" },
    ]);
    const rows = draftSecretReach(scopes, byKey.get("publish"), "Owner", false);
    expect(
      rows.map((r) => [r.scope.id, r.nearer, r.eligible, r.shadowed?.scopeId]),
    ).toEqual([
      ["Owner", false, true, "Root"],
      ["Alpha", true, false, undefined],
      ["Beta", true, false, undefined],
      ["Zeta", false, false, "Root"],
    ]);
  });
  it("does not skip a local-only same-key ancestor for one higher in the tree", () => {
    const byKey = indexDraftSecrets([secret("Root"), secret("Owner", false)]);
    const rows = draftSecretReach(scopes, byKey.get("publish"), "Alpha", true);
    expect(
      rows.map((row) => [row.scope.id, row.eligible, row.shadowed]),
    ).toEqual([
      ["Alpha", true, undefined],
      ["Beta", true, undefined],
    ]);
  });
});
