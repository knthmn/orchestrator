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

const { AgentList, questionsByAgent, questionsFirst } =
  await import("./AgentList");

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
                  text: "## The **build** for PR #52 is `fixed`.",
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
    expect(
      within(webRow).getByText("The build for PR #52 is fixed."),
    ).toBeVisible();
    expect(within(leadRow).queryByText("New message")).toBeNull();
  });

  it("puts agents with open questions first, newest first, with the count and the newest question", () => {
    const asked = (id: string, agentId: string, at: string, text: string) => ({
      id,
      agentId,
      question: text,
      options: [],
      freeText: true,
      quotes: [],
      askedAt: new Date(at),
      state: "open" as const,
      answeredBy: null,
      answer: null,
      closedAt: null,
    });
    const questions = questionsByAgent([
      asked("q1", web.id, "2026-11-24T09:00:00Z", "Older question?"),
      asked("q2", web.id, "2026-11-24T09:30:00Z", "Which merge strategy?"),
      asked("q3", lead.id, "2026-11-24T10:00:00Z", "Lead question?"),
    ]);
    const ordered = questionsFirst([web, lead], questions);
    render(
      <ComponentTestingProvider>
        <AgentList
          agents={ordered}
          scopeNames={new Map()}
          questions={questions}
        />
      </ComponentTestingProvider>,
    );

    const [leadRow, webRow] = screen.getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(leadRow).toHaveTextContent("Lead");
    expect(within(webRow).getByText("2 open questions")).toBeVisible();
    expect(within(webRow).getByText("Which merge strategy?")).toBeVisible();
  });
});
