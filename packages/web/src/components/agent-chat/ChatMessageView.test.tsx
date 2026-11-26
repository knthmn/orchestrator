import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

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

  it("shows a message to people apart from the log, with what it quotes", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Implementer"
          message={{
            role: "people",
            key: "entry-1-c1",
            text: "The build is **fixed**.",
            sentAt: "2026-11-20T09:42:00.000Z",
            quotes: [
              {
                id: "m3",
                from: { type: "user", userId: "u1", name: "Ann" },
                sentAt: "2026-11-20T09:15:00.000Z",
                text: "Is the build fixed?",
              },
            ],
            status: "sent",
            error: undefined,
          }}
        />
      </ComponentTestingProvider>,
    );

    const message = screen.getByRole("article", {
      name: "Message to people from Implementer",
    });
    expect(message).toHaveTextContent("To people");
    expect(within(message).getByText("fixed").tagName).toBe("STRONG");
    expect(message).toHaveTextContent("2026");
    expect(within(message).getByText("Quotes 1 message")).toBeVisible();
    expect(within(message).getByText("Is the build fixed?")).not.toBeVisible();
  });

  it("says why a message to people was not posted", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Implementer"
          message={{
            role: "people",
            key: "entry-1-c1",
            text: "see m9",
            sentAt: undefined,
            quotes: [],
            status: "failed",
            error: "m9: no such message",
          }}
        />
      </ComponentTestingProvider>,
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Not posted: m9: no such message")).toBeVisible();
  });

  it("shows which question a person's message answers", () => {
    render(
      <ComponentTestingProvider>
        <ChatMessageView
          agentLabel="Implementer"
          message={{
            role: "user",
            key: "entry-5",
            text: "Squash",
            from: { type: "user", userId: "u1", name: "Ann" },
            sentAt: "2026-11-24T10:44:00.000Z",
            quotes: [],
            attachments: [],
            answers: { id: "q12", question: "Squash or rebase?" },
          }}
        />
      </ComponentTestingProvider>,
    );
    expect(screen.getByText("Answer to: Squash or rebase?")).toBeVisible();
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
