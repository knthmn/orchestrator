import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { ChatMessageView } from "./ChatMessageView";
import { QuotedDeskMessages } from "./QuotedMessages";

describe("ChatMessageView", () => {
  it.each(["Taylor Morgan", "taylor.morgan@example.com"])(
    "keeps sender %s accessible and shows a relative timestamp",
    async (name) => {
      const user = userEvent.setup();
      const sentAt = new Date().toISOString();
      render(
        <ComponentTestingProvider>
          <ChatMessageView
            agentLabel="Lead"
            message={{
              role: "user",
              key: "user-message",
              quotes: [],
              attachments: [],
              text: "Review the release checklist",
              from: { type: "user", userId: "user-1", name },
              sentAt,
            }}
          />
        </ComponentTestingProvider>,
      );
      const sender = screen.getByRole("button", { name });
      expect(sender).toHaveClass("max-w-40", "truncate");
      await user.tab();
      expect(sender).toHaveFocus();
      expect(await screen.findAllByText(name)).toHaveLength(2);
      const timestamp = screen.getByRole("button", { name: "just now" });
      expect(timestamp.querySelector("time")).toHaveAttribute(
        "datetime",
        sentAt,
      );
      expect(timestamp).toHaveAccessibleDescription(
        new RegExp(String(new Date(sentAt).getFullYear())),
      );
    },
  );

  it("labels quoted files that were not shared", async () => {
    const user = userEvent.setup();
    const file = { mimeType: "text/plain", size: 1 };
    render(
      <ComponentTestingProvider>
        <QuotedDeskMessages
          quotes={[
            {
              id: "m4",
              from: { type: "user", userId: "user-1", name: "Ann" },
              sentAt: "2026-01-01T00:00:00.000Z",
              text: "old",
              attachments: [
                { ...file, id: "a", name: "shared.txt" },
                { ...file, id: "b", name: "private.txt", notShared: true },
              ],
            },
          ]}
        />
      </ComponentTestingProvider>,
    );
    await user.click(screen.getByText("Quotes 1 message"));
    const [shared, unshared] = within(
      screen.getByRole("group", { name: "Attached files" }),
    ).getAllByRole("listitem");
    expect(shared).not.toHaveTextContent("Not shared");
    expect(unshared).toHaveTextContent("private.txt");
    expect(unshared).toHaveTextContent("Not shared");
    expect(
      screen.getByRole("link", { name: /private\.txt/ }),
    ).toHaveAccessibleDescription("Not shared");
    expect(
      screen.getByRole("link", { name: /shared\.txt/ }),
    ).not.toHaveAccessibleDescription();
  });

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
            toolCalls: 0,
            sentAt: undefined,
            key: "entry-2",
            text: "",
            parts: [],
            status: "error",
          }}
        />
      </ComponentTestingProvider>,
    );

    expect(screen.getByText("The answer failed.")).toBeVisible();
    expect(screen.queryByText(/Send the message again/)).toBeNull();
  });
  it("shows tool calls as lines that expand to their input and output", async () => {
    const user = userEvent.setup();
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Worker"
          message={{
            role: "assistant",
            toolCalls: 0,
            sentAt: undefined,
            key: "entry-3",
            text: "Done.",
            status: "done",
            parts: [
              {
                type: "tool",
                id: "call-1",
                name: "bash",
                input: { command: "git status" },
                status: "done",
                output: "clean",
              },
              {
                type: "tool",
                id: "call-2",
                name: "bash",
                input: { command: "pnpm nope" },
                status: "failed",
                output: "command not found",
              },
              { type: "text", text: "Done." },
            ],
          }}
        />
      </ComponentTestingProvider>,
    );

    const ran = screen.getByRole("button", { name: "Ran bash git status" });
    expect(ran).toHaveAttribute("aria-expanded", "false");
    await user.click(ran);
    expect(ran).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("clean")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Failed bash pnpm nope" }),
    );
    expect(await screen.findByText("Error")).toBeVisible();
    expect(screen.getByText("command not found")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy answer" })).toBeVisible();
  });

  it("keeps thinking open while the answer is written", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Worker"
          message={{
            role: "assistant",
            toolCalls: 0,
            sentAt: undefined,
            key: "live",
            text: "",
            status: "writing",
            parts: [{ type: "thinking", text: "Hmm" }],
          }}
        />
      </ComponentTestingProvider>,
    );

    expect(screen.getByRole("button", { name: "Thinking" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
  });
  it("never shows the value of a secret a tool call stores", async () => {
    const user = userEvent.setup();
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Worker"
          message={{
            role: "assistant",
            toolCalls: 0,
            sentAt: undefined,
            key: "entry-4",
            text: "",
            status: "done",
            parts: [
              {
                type: "tool",
                id: "call-1",
                name: "set_secret_value",
                input: { key: "github", value: "ghp_supersecret" },
                status: "done",
                output: "Saved.",
              },
            ],
          }}
        />
      </ComponentTestingProvider>,
    );

    await user.click(
      screen.getByRole("button", { name: "Ran set_secret_value" }),
    );

    expect(await screen.findByText("Saved.")).toBeVisible();
    expect(document.body).not.toHaveTextContent("ghp_supersecret");
  });

  it("renders answer links as real links and copies the answer text", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Worker"
          message={{
            role: "assistant",
            toolCalls: 0,
            sentAt: undefined,
            key: "entry-5",
            text: "See [the docs](https://example.com/docs).\n\nDone.",
            status: "done",
            parts: [
              {
                type: "text",
                text: "See [the docs](https://example.com/docs).",
              },
              {
                type: "tool",
                id: "call-1",
                name: "bash",
                input: { command: "ls" },
                status: "done",
                output: "",
              },
              { type: "text", text: "Done." },
            ],
          }}
        />
      </ComponentTestingProvider>,
    );

    expect(screen.getByRole("link", { name: "the docs" })).toHaveAttribute(
      "href",
      "https://example.com/docs",
    );
    await user.click(screen.getByRole("button", { name: "Copy answer" }));
    expect(writeText).toHaveBeenCalledWith(
      "See [the docs](https://example.com/docs).\n\nDone.",
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  });
  it("shows fenced code in an answer as a code block with a copy button", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Worker"
          message={{
            role: "assistant",
            toolCalls: 0,
            sentAt: undefined,
            key: "entry-6",
            text: "Run:\n\n```sh\nls -la\n```",
            status: "done",
            parts: [{ type: "text", text: "Run:\n\n```sh\nls -la\n```" }],
          }}
        />
      </ComponentTestingProvider>,
    );

    const code = screen.getByText("ls -la").closest("[data-slot=code-block]");
    expect(code).not.toBeNull();
    expect(
      within(code as HTMLElement).getByRole("button", { name: "Copy" }),
    ).toBeInTheDocument();
  });
});
