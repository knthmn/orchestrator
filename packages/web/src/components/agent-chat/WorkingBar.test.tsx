import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    search,
    children,
    to,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    to: string;
    search: (previous: object) => { subagent: number };
    children: ReactNode;
  }) => (
    <a href={`${to}?subagent=${String(search({}).subagent)}`} {...props}>
      {children}
    </a>
  ),
}));

const { WorkingBar } = await import("./WorkingBar");

describe("WorkingBar", () => {
  it("describes the running tool call and how long it has run", () => {
    vi.useFakeTimers({ now: new Date("2026-12-09T09:20:12.000Z") });
    try {
      render(
        <WorkingBar
          activity={{
            type: "tool",
            name: "bash",
            input: { command: "vp test run" },
            since: "2026-12-09T09:20:00.000Z",
          }}
          subagents={[]}
        />,
        { wrapper: ComponentTestingProvider },
      );
      expect(
        screen.getByRole("status", { name: "Agent activity" }),
      ).toHaveTextContent("WorkingRunning vp test run, 12 sec");
      expect(screen.getByText(", 12 sec")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the tool name for an unknown tool", () => {
    render(
      <WorkingBar
        activity={{ type: "tool", name: "lint", input: {}, since: undefined }}
        subagents={[]}
      />,
      { wrapper: ComponentTestingProvider },
    );
    expect(screen.getByText("Calling lint")).toBeInTheDocument();
  });

  it("counts the working subagents and links the first two", () => {
    render(
      <WorkingBar
        activity={{ type: "waiting" }}
        subagents={[
          { conversationId: 2, name: "spec-reader" },
          { conversationId: 3, name: "gitlab" },
          { conversationId: 4, name: "linter" },
        ]}
      />,
      { wrapper: ComponentTestingProvider },
    );
    const bar = screen.getByRole("status", { name: "Agent activity" });
    expect(bar).toHaveTextContent("Waiting for subagents");
    expect(bar).toHaveTextContent("3 subagents");
    expect(bar).toHaveTextContent("and 1 more");
    expect(screen.getByRole("link", { name: "spec-reader" })).toHaveAttribute(
      "href",
      ".?subagent=2",
    );
    expect(screen.queryByRole("link", { name: "linter" })).toBeNull();
  });
});
