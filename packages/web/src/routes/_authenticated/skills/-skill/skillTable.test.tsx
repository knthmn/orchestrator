import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { SkillScope, SkillSummaryDto } from "@/definitions/skill.defn";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params: Record<string, string>;
    children: ReactNode;
  }) => (
    <a
      href={Object.entries(params).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
    >
      {children}
    </a>
  ),
}));

const { SkillTable } = await import("./SkillTable");

const scope = (id: string, name: string): SkillScope => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
});
const release = scope("00000000-0000-4000-8000-000000000001", "Release");
const web = scope("00000000-0000-4000-8000-000000000002", "Web");
const billing = scope("00000000-0000-4000-8000-000000000003", "Billing");

const skill = (
  id: string,
  owner: SkillScope,
  usedBy: SkillScope[] | null,
  problems: SkillSummaryDto["problems"] = [],
): SkillSummaryDto => ({
  id,
  scope: owner,
  name: "checklist",
  description: "Release checklist.",
  problems,
  updatedAt: new Date(0),
  updatedBy: null,
  publishedAt: usedBy === null ? null : new Date(0),
  usedBy: (usedBy ?? []).map((used) => ({
    scope: used,
    enabledAt: new Date(0),
    enabledBy: null,
  })),
});

describe("SkillTable", () => {
  it("shows one row per skill with its owner, use and problem", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    render(
      <ComponentTestingProvider>
        <SkillTable
          skills={[
            skill("a", release, [web, billing]),
            skill("b", web, []),
            skill("c", billing, null, ["NO_FRONT_MATTER"]),
          ]}
          filterIds={new Set([billing.id])}
          sort={{ key: "name", direction: "asc" }}
          onSort={onSort}
          focusRef={{ current: null }}
        />
      </ComponentTestingProvider>,
    );

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const [first, second, third] = rows.map((row) => within(row));
    expect(first?.getByRole("link", { name: /checklist/ })).toHaveAttribute(
      "href",
      "/skills/release/checklist",
    );
    expect(first?.getByRole("link", { name: "Release" })).toHaveAttribute(
      "href",
      "/scopes/release",
    );
    expect(first?.getByTitle("Web, Billing")).toHaveTextContent(
      "Billing and 1 more",
    );
    expect(second?.getByText("No other scope")).toBeVisible();
    expect(third?.queryByText("Global")).toBeNull();
    expect(
      third?.getByText("SKILL.md does not start with front matter."),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Owner" }));
    expect(onSort).toHaveBeenCalledWith("scope");
  });
});
