import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { SubagentUsageLine, SubagentUsageSummary } from "./SubagentUsage";

const first = {
  conversationId: 2,
  inputTokens: 12_345,
  outputTokens: 155,
  share: 0.25,
};

describe("subagent token usage", () => {
  it("shows the helper’s own compact counts with the precise count available to assistive technology and on hover", () => {
    render(<SubagentUsageLine usage={first} />, {
      wrapper: ComponentTestingProvider,
    });
    const line = within(screen.getByLabelText("Subagent token usage"));
    const compact = line.getByTitle("12,345");
    expect(within(compact).getByText("12.3K")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(compact).getByText("12,345")).toHaveClass("sr-only");
    expect(line.getByText("155")).toBeVisible();
    expect(line.getByText("25%")).toBeVisible();
  });

  it("uses the inclusive total without adding helper usage twice", () => {
    render(
      <SubagentUsageSummary
        usage={{
          parentTotalTokens: 50_000,
          subagents: [
            first,
            {
              conversationId: 3,
              inputTokens: 4_500,
              outputTokens: 500,
              share: 0.1,
            },
          ],
        }}
      />,
      { wrapper: ComponentTestingProvider },
    );
    expect(screen.getByTitle("50,000")).toHaveTextContent("50K");
    expect(screen.getByText("35%")).toBeVisible();
  });

  it("distinguishes missing usage, a measured zero and a zero denominator", () => {
    const { rerender } = render(<SubagentUsageLine usage={undefined} />, {
      wrapper: ComponentTestingProvider,
    });
    expect(screen.getByText("Token usage unavailable")).toBeVisible();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    rerender(
      <SubagentUsageLine
        usage={{ conversationId: 3, inputTokens: 0, outputTokens: 0, share: 0 }}
      />,
    );
    expect(screen.getByText("0%")).toBeVisible();
    rerender(
      <SubagentUsageSummary usage={{ parentTotalTokens: 0, subagents: [] }} />,
    );
    expect(screen.getByText("0")).toBeVisible();
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
  });
});
