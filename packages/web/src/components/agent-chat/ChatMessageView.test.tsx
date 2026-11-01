import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { ChatMessageView } from "./ChatMessageView";

describe("ChatMessageView", () => {
  it("shows a subagent report with images as links", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Lead"
          message={{
            role: "subagent",
            key: "entry-1",
            name: "reviewer",
            status: "answered",
            text: "Looks fine ![chart](https://example.com/chart.png)",
          }}
        />
      </ComponentTestingProvider>,
    );

    const report = screen.getByRole("article", {
      name: "Report from subagent reviewer",
    });
    expect(report).toHaveTextContent("Subagent reviewer reports");
    expect(screen.getByRole("link", { name: "chart" })).toHaveAttribute(
      "href",
      "https://example.com/chart.png",
    );
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not ask to resend a failed answer in a transcript", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="reviewer"
          transcript
          message={{
            role: "assistant",
            key: "entry-2",
            text: "",
            thinking: "",
            status: "error",
          }}
        />
      </ComponentTestingProvider>,
    );

    expect(screen.getByText("The answer failed.")).toBeVisible();
    expect(screen.queryByText(/Send the message again/)).toBeNull();
  });
});
