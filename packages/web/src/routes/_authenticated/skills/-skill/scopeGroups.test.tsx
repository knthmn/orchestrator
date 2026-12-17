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

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const ROOT = "00000000-0000-4000-8000-000000000001";
const WEB = "00000000-0000-4000-8000-000000000002";
const EMPTY = "00000000-0000-4000-8000-000000000003";
const scopes = [
  scope(ROOT, "General"),
  scope(WEB, "Web"),
  scope(EMPTY, "Empty"),
];

const skill = (
  id: string,
  scopeDto: ScopeDto,
  name: string,
): SkillSummaryDto => ({
  id,
  scope: {
    id: scopeDto.id,
    slug: scopeDto.slug,
    name: scopeDto.name,
    color: scopeDto.color,
  },
  name,
  description: `About ${name}.`,
  problems: [],
  updatedAt: new Date(0),
  updatedBy: null,
});

describe("ScopeGroups", () => {
  it("groups skills per scope by name and skips empty scopes", () => {
    const [root, web] = scopes as [ScopeDto, ScopeDto];
    render(
      <ComponentTestingProvider>
        <ScopeGroups
          scopes={scopes}
          skills={[
            skill("00000000-0000-4000-8000-0000000000d1", web, "deploy"),
            skill("00000000-0000-4000-8000-0000000000d2", root, "deploy"),
            skill("00000000-0000-4000-8000-0000000000d3", web, "lint"),
          ]}
        />
      </ComponentTestingProvider>,
    );

    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "General1",
      "Web2",
    ]);
    const webGroup = within(headings[1]?.closest("section") as HTMLElement);
    expect(webGroup.getByRole("link", { name: /deploy/ })).toHaveAttribute(
      "href",
      "/skills/web/deploy",
    );
    expect(screen.queryByText(/Overrid/)).toBeNull();
  });
});
