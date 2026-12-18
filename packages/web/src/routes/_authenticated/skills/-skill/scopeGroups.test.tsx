import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";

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

const { ScopeGroups } = await import("./ScopeGroups");
const { skillEntries } = await import("./skillList");

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const RELEASE = "00000000-0000-4000-8000-000000000001";
const WEB = "00000000-0000-4000-8000-000000000002";
const BILLING = "00000000-0000-4000-8000-000000000003";
const release = scope(RELEASE, "Release");
const web = scope(WEB, "Web");
const billing = scope(BILLING, "Billing");
const scopes = [release, web, billing];

const skillScope = (s: ScopeDto) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  color: s.color,
});

const skill = (
  id: string,
  owner: ScopeDto,
  name: string,
  usedBy: ScopeDto[] | null = null,
): SkillSummaryDto => ({
  id,
  scope: skillScope(owner),
  name,
  description: `About ${name}.`,
  problems: [],
  updatedAt: new Date(0),
  updatedBy: null,
  publishedAt: usedBy === null ? null : new Date(0),
  usedBy: (usedBy ?? []).map((used) => ({
    scope: skillScope(used),
    enabledAt: new Date(0),
    enabledBy: null,
  })),
});

describe("ScopeGroups", () => {
  it("shows enabled global skills in the scopes that use them, with their owner", () => {
    render(
      <ComponentTestingProvider>
        <ScopeGroups
          scopes={scopes}
          entries={skillEntries(
            [
              skill(
                "00000000-0000-4000-8000-0000000000d1",
                release,
                "checklist",
                [web],
              ),
              skill("00000000-0000-4000-8000-0000000000d2", web, "lint"),
            ],
            { globalOnly: false },
          )}
        />
      </ComponentTestingProvider>,
    );

    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Release1",
      "Web2",
    ]);
    const webGroup = within(headings[1]?.closest("section") as HTMLElement);
    expect(webGroup.getByRole("link", { name: /checklist/ })).toHaveAttribute(
      "href",
      "/skills/release/checklist",
    );
    expect(webGroup.getByText(/From/)).toBeVisible();
    expect(webGroup.getByRole("link", { name: "Release" })).toHaveAttribute(
      "href",
      "/scopes/release",
    );
    const releaseGroup = within(headings[0]?.closest("section") as HTMLElement);
    expect(releaseGroup.getByText("Used by")).toBeVisible();
    expect(releaseGroup.getByText("Global")).toBeVisible();
    expect(releaseGroup.getByRole("link", { name: "Web" })).toHaveAttribute(
      "href",
      "/scopes/web",
    );
  });
});
