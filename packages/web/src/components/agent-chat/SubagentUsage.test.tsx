import { render, screen } from "@testing-library/react";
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
  it("shows the helper’s own compact counts with the exact counts available to assistive technology", () => {
    render(<SubagentUsageLine usage={first} />, {
      wrapper: ComponentTestingProvider,
    });
    expect(screen.getByText("12.3K").closest("[aria-hidden]")).not.toBeNull();
    expect(screen.getByText("155").closest("[aria-hidden]")).not.toBeNull();
    expect(
      screen.getByText("Input 12,345 tokens, output 155 tokens"),
    ).toHaveClass("sr-only");
  });

  it("sums the helpers against the inclusive total without adding them twice", () => {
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
    const summary = screen.getByText("50K tokens in total, 17.5K by subagents");
    expect(summary).toHaveAttribute("title", "50,000");
  });

  it("distinguishes missing usage from a measured zero", () => {
    const { rerender } = render(<SubagentUsageLine usage={undefined} />, {
      wrapper: ComponentTestingProvider,
    });
    expect(screen.getByText("Token usage unavailable")).toBeVisible();
    rerender(
      <SubagentUsageLine
        usage={{ conversationId: 3, inputTokens: 0, outputTokens: 0, share: 0 }}
      />,
    );
    expect(
      screen.getByText("Input 0 tokens, output 0 tokens"),
    ).toBeInTheDocument();
    rerender(
      <SubagentUsageSummary usage={{ parentTotalTokens: 0, subagents: [] }} />,
    );
    expect(screen.getByText("0 tokens in total, 0 by subagents")).toBeVisible();
  });
});
