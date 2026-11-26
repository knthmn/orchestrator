import { render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & { children: ReactNode }) => (
    <a href="#agent" {...props}>
      {children}
    </a>
  ),
}));

const { AgentList } = await import("./AgentList");

const agent = (id: string, name: string): AgentDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  role: "",
  instructions: "",
  tier: "medium",
  scopeId: "00000000-0000-4000-8000-000000000001",
  managesScope: false,
  archivedAt: null,
  createdAt: new Date(0),
});

const web = agent("6f9619ff-8b86-4011-b42d-00c04fc964f1", "Web");
const lead = agent("6f9619ff-8b86-4011-b42d-00c04fc964f2", "Lead");

describe("AgentList", () => {
  it("marks agents with a message the user has not read", () => {
    render(
      <ComponentTestingProvider>
        <AgentList
          agents={[web, lead]}
          scopeNames={new Map()}
          unread={
            new Map([
              [
                web.id,
                {
                  agentId: web.id,
                  text: "The **build** is `fixed`.",
                  at: new Date("2026-11-20T09:42:00Z"),
                },
              ],
            ])
          }
        />
      </ComponentTestingProvider>,
    );

    const [webRow, leadRow] = screen.getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(within(webRow).getByText("New message")).toBeVisible();
    expect(within(webRow).getByText("The build is fixed.")).toBeVisible();
    expect(within(leadRow).queryByText("New message")).toBeNull();
  });
});
