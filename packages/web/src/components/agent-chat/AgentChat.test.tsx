import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { DeskEvent } from "@/definitions/desk.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: {
      openQuestions: vi.fn(() => Promise.resolve({ questions: [], total: 0 })),
      events: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      subagents: vi.fn(),
      questions: vi.fn(),
    },
    attachments: { upload: vi.fn() },
    agents: { get: vi.fn(), list: vi.fn() },
    scopes: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));

const { AgentChat } = await import("./AgentChat");

const api = fake.client.desks;
const LEAD_ID = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

/** An event stream the test pushes batches into. */
function eventStream() {
  const batches: DeskEvent[][] = [];
  let wake = () => {};
  async function* iterate() {
    for (;;) {
      const batch = batches.shift();
      if (batch !== undefined) {
        yield batch;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  return {
    iterator: iterate(),
    push(batch: DeskEvent[]) {
      batches.push(batch);
      wake();
    },
  };
}

const snapshot = (entries: EntryRecord[] = [], running = false): DeskEvent => ({
  type: "snapshot",
  entries,
  ...(running ? { run: { inputs: [] } } : {}),
  tools: [],
  nestedTools: [],
  compactions: [],
  inbox: [],
  agent: {},
  usage: { models: {}, tools: {} },
});

const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const answer = (text: string): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "openai-completions",
  provider: "conn-test",
  model: "echo",
  usage,
  stopReason: "pending",
  timestamp: 0,
});

const deskMessage = (id: number, text: string): EntryRecord => ({
  id: id as EntryRecord["id"],
  conversationId: 1 as EntryRecord["conversationId"],
  kind: "desk.message",
  data: {
    from: { type: "user", userId: "user-1", name: "Ann" },
    sentAt: "2026-10-31T10:00:00.000Z",
  },
  model: [{ role: "user", content: text, timestamp: 0 }],
});

function renderChat(onPeopleMessage: () => void = () => {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <AgentChat
          agentId={LEAD_ID}
          agentName="Lead"
          userId="user-1"
          onPeopleMessage={onPeopleMessage}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

const peopleTurn = (id: number, text: string): EntryRecord[] => [
  {
    id: id as EntryRecord["id"],
    conversationId: 1 as EntryRecord["conversationId"],
    kind: "pi.assistant",
    model: [
      {
        ...answer(""),
        content: [
          {
            type: "toolCall",
            id: `call-${String(id)}`,
            name: "message_people",
            arguments: { text },
          },
        ],
        stopReason: "toolUse",
      },
    ],
  },
  {
    id: (id + 1) as EntryRecord["id"],
    conversationId: 1 as EntryRecord["conversationId"],
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: `call-${String(id)}`,
        toolName: "message_people",
        content: [{ type: "text", text: "Posted." }],
        isError: false,
        timestamp: 0,
      },
    ],
  },
];

describe("AgentChat", () => {
  let stream: ReturnType<typeof eventStream>;

  beforeEach(() => {
    vi.resetAllMocks();
    stream = eventStream();
    api.events.mockResolvedValue(stream.iterator);
    api.stop.mockResolvedValue({ withdrawn: [] });
    api.questions.mockResolvedValue({ questions: [] });
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  it("sends a message and shows it once the desk has it", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8 });
    renderChat();
    stream.push([snapshot(), { type: "queue", items: [] }]);
    await screen.findByText(/No messages yet/);

    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");

    expect(api.send).toHaveBeenCalledWith({
      agentId: LEAD_ID,
      content: "hello",
      requestId: expect.any(String) as string,
      attachmentIds: [],
      delivery: "steer",
    });
    expect(screen.getByLabelText("Your message")).toHaveValue("");
    const conversation = screen.getByRole("list", { name: "Conversation" });
    expect(await within(conversation).findByText("Sending")).toBeVisible();

    stream.push([
      {
        type: "message_start",
        message: { role: "user", content: "hello", timestamp: 0 },
      },
      { type: "message_end", entry: deskMessage(7, "hello") },
      {
        type: "submission",
        record: {
          id: 8 as never,
          conversationId: 1 as never,
          type: "input",
          status: "placed",
          entry: 7 as never,
        },
      },
      { type: "run_start", inputs: [8 as never] },
      { type: "message_start", message: answer("**Hi** there") },
    ]);

    expect(await within(conversation).findByText("Hi")).toHaveProperty(
      "tagName",
      "STRONG",
    );
    expect(within(conversation).queryByText("Sending")).toBeNull();
    expect(within(conversation).getAllByText("hello")).toHaveLength(1);
    expect(within(conversation).getByText(/^Ann · /)).toBeVisible();
  });

  it("attaches picked and pasted files and sends them", async () => {
    const user = userEvent.setup();
    let finish = () => {};
    api.send.mockResolvedValue({ submissionId: 8 });
    fake.client.attachments.upload
      .mockImplementationOnce(
        ({ file }: { file: File }) =>
          new Promise((resolve) => {
            finish = () => {
              resolve({
                id: "11111111-1111-4111-8111-111111111111",
                name: file.name,
                mimeType: "text/plain",
                size: file.size,
              });
            };
          }),
      )
      .mockImplementationOnce(({ file }: { file: File }) =>
        Promise.resolve({
          id: "22222222-2222-4222-8222-222222222222",
          name: file.name,
          mimeType: "image/png",
          size: file.size,
        }),
      );
    renderChat();
    stream.push([snapshot()]);

    await user.upload(
      screen.getByLabelText("Files to attach"),
      new File(["notes"], "notes.txt", { type: "text/plain" }),
    );
    const files = screen.getByRole("list", { name: "Files to send" });
    expect(within(files).getByText("notes.txt")).toBeVisible();
    expect(within(files).getByText("Uploading")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    await user.click(screen.getByLabelText("Your message"));
    await user.paste({
      files: [new File(["png"], "shot.png", { type: "image/png" })],
      getData: () => "",
    } as unknown as DataTransfer);
    expect(await within(files).findByText("shot.png")).toBeVisible();
    finish();
    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(api.send).toHaveBeenCalledWith({
      agentId: LEAD_ID,
      content: "",
      requestId: expect.any(String) as string,
      attachmentIds: [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
      ],
      delivery: "steer",
    });
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    const conversation = screen.getByRole("list", { name: "Conversation" });
    expect(
      within(conversation).getByRole("img", { name: "shot.png" }),
    ).toHaveAttribute(
      "src",
      "/api/attachments/22222222-2222-4222-8222-222222222222",
    );
    expect(
      within(conversation).getByRole("link", { name: /notes\.txt/ }),
    ).toHaveAttribute(
      "href",
      "/api/attachments/11111111-1111-4111-8111-111111111111",
    );
  });

  it("refuses files over the size limit and lets a failed upload be removed", async () => {
    const user = userEvent.setup();
    fake.client.attachments.upload.mockRejectedValue(new Error("offline"));
    renderChat();
    stream.push([snapshot()]);
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });

    await user.upload(screen.getByLabelText("Files to attach"), big);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "a file can be at most 25 MB",
    );
    expect(fake.client.attachments.upload).not.toHaveBeenCalled();

    await user.upload(
      screen.getByLabelText("Files to attach"),
      new File(["x"], "small.txt"),
    );
    expect(await screen.findByText("Upload failed")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Remove small.txt" }));
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("adds a new line with Shift+Enter", async () => {
    const user = userEvent.setup();
    renderChat();
    stream.push([snapshot()]);

    await user.type(
      screen.getByLabelText("Your message"),
      "one{Shift>}{Enter}{/Shift}two",
    );

    expect(screen.getByLabelText("Your message")).toHaveValue("one\ntwo");
    expect(api.send).not.toHaveBeenCalled();
  });

  it("adds a new line with Enter on a touch screen", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: query === "(pointer: coarse)" })),
    );
    try {
      renderChat();
      stream.push([snapshot()]);

      await user.type(screen.getByLabelText("Your message"), "one{Enter}two");

      expect(screen.getByLabelText("Your message")).toHaveValue("one\ntwo");
      expect(api.send).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers to steer or queue only while an answer runs", async () => {
    renderChat();
    stream.push([snapshot()]);
    expect(await screen.findByPlaceholderText("Message Lead")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Queue for after this answer" }),
    ).toBeNull();

    stream.push([snapshot([deskMessage(7, "one")], true)]);

    expect(
      await screen.findByPlaceholderText(
        "Message Lead. It reads it after its current step.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Send now, read after the current step",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    ).toBeVisible();
  });

  it("queues an answer as a follow-up with the queue button, and shows which question it answers", async () => {
    const user = userEvent.setup();
    api.questions.mockResolvedValue({
      questions: [
        {
          id: "q3",
          agentId: LEAD_ID,
          question: "Squash or rebase?",
          options: [],
          freeText: true,
          quotes: [],
          askedAt: new Date(0),
          state: "open",
          answeredBy: null,
          answer: null,
          closedAt: null,
        },
      ],
    });
    api.send.mockReturnValue(new Promise(() => {}));
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    await screen.findByText("Your message answers: Squash or rebase?");

    await user.type(screen.getByLabelText("Your message"), "Squash");
    await user.click(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    );

    expect(api.send).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "Squash",
        answers: "q3",
        delivery: "followUp",
      }),
    );
    expect(
      await screen.findByText("Answer to: Squash or rebase?"),
    ).toBeVisible();
  });

  it("steers with Enter and queues a follow-up with the queue button", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 10 });
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    const composer = await screen.findByLabelText("Your message");

    await user.type(composer, "use tmp{Enter}");
    await user.type(composer, "then open a PR");
    await user.click(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    );

    expect(api.send).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ content: "use tmp", delivery: "steer" }),
    );
    expect(api.send).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        content: "then open a PR",
        delivery: "followUp",
      }),
    );
    expect(composer).toHaveValue("");
    expect(composer).toHaveFocus();
  });

  it("moves focus to the message field when the answer ends under the queue button", async () => {
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    const queue = await screen.findByRole("button", {
      name: "Queue for after this answer",
    });
    queue.focus();
    expect(queue).toHaveFocus();

    stream.push([{ type: "run_end", inputs: [] }]);

    await vi.waitFor(() => {
      expect(screen.getByLabelText("Your message")).toHaveFocus();
    });
    expect(
      screen.queryByRole("button", { name: "Queue for after this answer" }),
    ).toBeNull();
  });

  it("leaves focus alone when the answer ends after the user moved away", async () => {
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    const queue = await screen.findByRole("button", {
      name: "Queue for after this answer",
    });
    queue.focus();
    queue.blur();

    stream.push([{ type: "run_end", inputs: [] }]);

    await vi.waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Queue for after this answer" }),
      ).toBeNull();
    });
    expect(screen.getByLabelText("Your message")).not.toHaveFocus();
  });

  it("shows the spinner on the button that sent the pending message", async () => {
    const user = userEvent.setup();
    api.send.mockReturnValue(new Promise(() => {}));
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    await user.type(await screen.findByLabelText("Your message"), "later");

    await user.click(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    );

    expect(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("button", {
        name: "Send now, read after the current step",
      }),
    ).not.toHaveAttribute("aria-busy", "true");
  });

  it("says how each waiting message is delivered", async () => {
    renderChat();
    stream.push([
      snapshot([deskMessage(7, "one")], true),
      {
        type: "queue",
        items: [
          { submissionId: 10, text: "use tmp", delivery: "steer" },
          { submissionId: 11, text: "then open a PR", delivery: "followUp" },
        ],
      },
    ]);
    const conversation = screen.getByRole("list", { name: "Conversation" });

    expect(
      await within(conversation).findByText("Sent after the current step"),
    ).toBeVisible();
    expect(
      within(conversation).getByText("Queued as a follow-up"),
    ).toBeVisible();
  });

  it("stops the answer and puts the user's own queued messages back", async () => {
    const user = userEvent.setup();
    const sentBy = (userId: string) => ({
      from: { type: "user" as const, userId, name: userId },
      sentAt: "2026-10-31T10:00:00.000Z",
    });
    api.stop.mockResolvedValue({
      withdrawn: [
        { submissionId: 10, text: "two", data: sentBy("user-1") },
        { submissionId: 11, text: "theirs", data: sentBy("user-2") },
      ],
    });
    renderChat();
    stream.push([
      snapshot([deskMessage(7, "one")], true),
      {
        type: "queue",
        items: [{ submissionId: 10, text: "two", delivery: "followUp" }],
      },
    ]);
    const conversation = screen.getByRole("list", { name: "Conversation" });
    expect(
      await within(conversation).findByText("Queued as a follow-up"),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Your message"), "draft");

    await user.click(screen.getByRole("button", { name: "Stop answer" }));

    expect(api.stop).toHaveBeenCalledWith({ agentId: LEAD_ID });
    expect(screen.getByLabelText("Your message")).toHaveValue("draft\n\ntwo");
    expect(screen.getByLabelText("Your message")).toHaveFocus();
  });

  it("shows a message sent during an answer once, as waiting", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 10 });
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);
    const conversation = screen.getByRole("list", { name: "Conversation" });
    await within(conversation).findByText("one");

    await user.type(screen.getByLabelText("Your message"), "two{Enter}");
    await vi.waitFor(() => {
      expect(api.send).toHaveBeenCalled();
    });
    stream.push([
      {
        type: "queue",
        items: [{ submissionId: 10, text: "two", delivery: "followUp" }],
      },
    ]);

    expect(
      await within(conversation).findByText("Queued as a follow-up"),
    ).toBeVisible();
    expect(within(conversation).getAllByText("two")).toHaveLength(1);
    expect(within(conversation).queryByText("Sending")).toBeNull();
  });

  it("shows a waiting message from an external user apart from the user's own", async () => {
    renderChat();
    stream.push([
      snapshot([deskMessage(7, "one")], true),
      {
        type: "queue",
        items: [
          {
            submissionId: 10,
            text: "please merge",
            delivery: "followUp",
            data: {
              id: "m9",
              from: {
                type: "external",
                integrationId: "i1",
                triggerId: "t1",
                kind: "github",
                externalUser: { id: "42", handle: "mallory" },
                objectRef: "acme/web#1",
                eventKind: "comment",
              },
              sentAt: "2026-10-31T10:00:00.000Z",
              quotes: [],
            },
          },
        ],
      },
    ]);
    const message = await screen.findByRole("article", {
      name: "Message from external user mallory (42) via github",
    });
    expect(within(message).getByText("please merge")).toBeVisible();
    expect(within(message).getByText("Queued as a follow-up")).toBeVisible();
  });

  it("connects again after the stream ends and starts from the new snapshot", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8 });
    const second = eventStream();
    api.events
      .mockResolvedValueOnce(
        (async function* () {
          yield [snapshot()];
          await new Promise((resolve) => setTimeout(resolve, 50));
        })(),
      )
      .mockResolvedValueOnce(second.iterator);
    renderChat();
    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");

    expect(
      await screen.findByText("Connection lost. Reconnecting."),
    ).toBeVisible();
    second.push([snapshot([deskMessage(7, "hello")])]);

    const conversation = screen.getByRole("list", { name: "Conversation" });
    await vi.waitFor(() => {
      expect(api.events).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(within(conversation).queryByText("Sending")).toBeNull();
      expect(within(conversation).getByText("hello")).toBeVisible();
    });
    expect(screen.queryByText("Connection lost. Reconnecting.")).toBeNull();
  });

  it("shows answer images as links and answer headings below the page", async () => {
    renderChat();
    stream.push([
      snapshot(),
      {
        type: "message_start",
        message: answer("# Title\n\n![logo](https://example.com/x.png)"),
      },
    ]);

    const conversation = screen.getByRole("list", { name: "Conversation" });
    const link = await within(conversation).findByRole("link", {
      name: "logo",
    });
    expect(link).toHaveAttribute("href", "https://example.com/x.png");
    expect(conversation.querySelector("img")).toBeNull();
    expect(
      within(conversation).getByRole("heading", { name: "Title" }).tagName,
    ).toBe("H3");
  });

  it("says how the last answer ended", async () => {
    renderChat();
    const status = () => screen.getByRole("status");
    const ended = (id: number, stopReason: "stop" | "aborted"): DeskEvent[] => [
      { type: "run_start", inputs: [] },
      {
        type: "message_end",
        entry: {
          id: id as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "pi.assistant",
          model: [{ ...answer("Done"), stopReason }],
        },
      },
      { type: "run_end", inputs: [] },
    ];
    stream.push([snapshot([deskMessage(7, "one")])]);
    await screen.findByText("one");
    expect(status()).toHaveTextContent("");

    stream.push(ended(8, "stop"));
    await vi.waitFor(() => {
      expect(status()).toHaveTextContent("Answer finished");
    });

    stream.push(ended(9, "aborted"));
    await vi.waitFor(() => {
      expect(status()).toHaveTextContent("Answer stopped");
    });

    stream.push([
      { type: "run_start", inputs: [] },
      {
        type: "submission",
        record: {
          id: 10 as never,
          conversationId: 1 as never,
          type: "input",
          status: "unanswered",
          reason: "no_model",
        },
      },
      { type: "run_end", inputs: [] },
    ]);
    await screen.findByRole("alert");
    expect(status()).toHaveTextContent("");
  });

  it("explains a missing medium model", async () => {
    renderChat();
    stream.push([
      snapshot(),
      {
        type: "submission",
        record: {
          id: 8 as never,
          conversationId: 1 as never,
          type: "input",
          status: "unanswered",
          reason: "no_model",
        },
      },
    ]);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("the medium model tier has no model");
    expect(
      within(alert).getByRole("link", { name: "Model providers" }),
    ).toHaveAttribute("href", "/settings/models");
  });

  it("says when a message is not sent because the agent is archived", async () => {
    const user = userEvent.setup();
    api.send.mockRejectedValue(
      new ORPCError("AGENT_ARCHIVED", { defined: true }),
    );
    renderChat();
    stream.push([snapshot()]);

    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");

    expect(
      await screen.findByText(
        "Not sent: this agent is archived. Revive it first.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  });

  it("offers to send a failed message again", async () => {
    const user = userEvent.setup();
    api.send.mockRejectedValueOnce(new Error("offline"));
    api.send.mockResolvedValueOnce({ submissionId: 8 });
    renderChat();
    stream.push([snapshot()]);

    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");
    await user.click(await screen.findByRole("button", { name: "Send again" }));

    expect(api.send).toHaveBeenCalledTimes(2);
    const [first, second] = api.send.mock.calls as [
      [{ requestId: string }],
      [{ requestId: string }],
    ];
    expect(second[0].requestId).toBe(first[0].requestId);
    expect(await screen.findByText("Sending")).toBeVisible();
  });

  it("sends a failed follow-up again as a follow-up", async () => {
    const user = userEvent.setup();
    api.send.mockRejectedValueOnce(new Error("offline"));
    api.send.mockResolvedValueOnce({ submissionId: 8 });
    renderChat();
    stream.push([snapshot([deskMessage(7, "one")], true)]);

    await user.type(await screen.findByLabelText("Your message"), "later");
    await user.click(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    );
    await user.click(await screen.findByRole("button", { name: "Send again" }));

    expect(api.send).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ content: "later", delivery: "followUp" }),
    );
  });
  it("shows messages from agents collapsed and the messages it sent", async () => {
    const user = userEvent.setup();
    const bobId = "0b0b0b0b-8b86-4011-b42d-00c04fc964ff";
    fake.client.agents.list.mockResolvedValue({
      agents: [{ id: bobId, slug: "bob", name: "Bob" }],
    });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [{ id: "scope-web", slug: "web", name: "Web team" }],
    });
    renderChat();
    const toolCall: AssistantMessage = {
      ...answer(""),
      content: [
        {
          type: "toolCall",
          id: "call-1",
          name: "send_message",
          arguments: { to: "bob", text: "please review" },
        },
        {
          type: "toolCall",
          id: "call-2",
          name: "send_message",
          arguments: { scope: "web", text: "for the web team" },
        },
      ],
      stopReason: "toolUse",
    };
    stream.push([
      snapshot([
        {
          id: 1 as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "pi.assistant",
          model: [toolCall],
        },
        {
          id: 2 as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "desk.message",
          data: {
            from: { type: "agent", agentId: bobId, slug: "bob", name: "Bob" },
            sentAt: "2026-10-31T10:00:00.000Z",
            prefix: "[message from Bob (@bob)]",
          },
          model: [
            {
              role: "user",
              content: "[message from Bob (@bob)]\n\nlooks good\nsecond line",
              timestamp: 0,
            },
          ],
        },
      ]),
      {
        type: "queue",
        items: [
          {
            submissionId: 9,
            text: "one more thing",
            delivery: "followUp",
            data: {
              from: { type: "agent", agentId: bobId, slug: "bob", name: "Bob" },
              sentAt: "2026-10-31T10:01:00.000Z",
              prefix: "[message from Bob (@bob)]",
            },
          },
        ],
      },
    ]);

    const toBob = await screen.findByRole("button", {
      name: "Sending a message to Bob",
    });
    await user.click(toBob);
    expect(await screen.findByText("please review")).toBeVisible();
    expect(
      await screen.findByRole("button", {
        name: "Sending a message to the scope Web team",
      }),
    ).toBeVisible();
    const messages = screen.getAllByRole("article", {
      name: "Message from Bob",
    });
    expect(messages).toHaveLength(2);
    const [received, waiting] = messages as [HTMLElement, HTMLElement];
    expect(
      within(received).getByRole("link", { name: "Bob (@bob)" }),
    ).toBeVisible();
    expect(within(received).getByText(/second line/)).not.toBeVisible();
    await user.click(within(received).getByText("looks good"));
    expect(within(received).getByText(/second line/)).toBeVisible();
    expect(within(waiting).getByText("Queued as a follow-up")).toBeVisible();
  });
  it("reports a new message to people that arrives after the chat loaded, not the ones it loaded with", async () => {
    const onPeopleMessage = vi.fn();
    renderChat(onPeopleMessage);
    stream.push([snapshot(peopleTurn(1, "first result"))]);
    await screen.findByText("first result");
    expect(onPeopleMessage).not.toHaveBeenCalled();

    const [call, result] = peopleTurn(3, "second result") as [
      EntryRecord,
      EntryRecord,
    ];
    stream.push([
      { type: "message_end", entry: call },
      { type: "message_end", entry: result },
    ]);
    await screen.findByText("second result");

    expect(onPeopleMessage).toHaveBeenCalledTimes(1);
  });

  it("names the open question that a message from the composer answers", async () => {
    api.questions.mockResolvedValue({
      questions: [
        {
          id: "q2",
          agentId: LEAD_ID,
          question: "An older question?",
          options: [],
          freeText: true,
          quotes: [],
          askedAt: new Date(0),
          state: "open",
          answeredBy: null,
          answer: null,
          closedAt: null,
        },
        {
          id: "q3",
          agentId: LEAD_ID,
          question: "Squash or rebase?\nWe need to decide today.",
          options: ["Squash", "Rebase"],
          freeText: true,
          quotes: [],
          askedAt: new Date(0),
          state: "open",
          answeredBy: null,
          answer: null,
          closedAt: null,
        },
      ],
    });
    renderChat();
    stream.push([snapshot()]);

    expect(
      await screen.findByText("Your message answers: Squash or rebase?"),
    ).toBeVisible();
    expect(screen.getByLabelText("Your message")).toHaveAccessibleDescription(
      /Your message answers: Squash or rebase\?/,
    );
  });

  it("sends the shown question's id, and puts the text back when someone answered first", async () => {
    const user = userEvent.setup();
    api.questions.mockResolvedValue({
      questions: [
        {
          id: "q3",
          agentId: LEAD_ID,
          question: "Squash or rebase?",
          options: [],
          freeText: true,
          quotes: [],
          askedAt: new Date(0),
          state: "open",
          answeredBy: null,
          answer: null,
          closedAt: null,
        },
      ],
    });
    api.send.mockRejectedValue(
      new ORPCError("QUESTION_CLOSED", {
        defined: true,
        status: 409,
        data: { state: "answered", answeredBy: "Ben" },
      }),
    );
    renderChat();
    stream.push([snapshot()]);
    await screen.findByText("Your message answers: Squash or rebase?");

    await user.type(screen.getByLabelText("Your message"), "Squash{Enter}");

    expect(api.send).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Squash", answers: "q3" }),
    );
    expect(
      await screen.findByText(
        "Ben answered that question first. Your text is back in the box.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Your message")).toHaveValue("Squash");
  });

  it("offers the composer the newest question that takes typed answers, not a buttons-only one", async () => {
    const base = {
      agentId: LEAD_ID,
      quotes: [],
      askedAt: new Date(0),
      state: "open" as const,
      answeredBy: null,
      answer: null,
      closedAt: null,
    };
    api.questions.mockResolvedValue({
      questions: [
        {
          ...base,
          id: "q3",
          question: "Typed question?",
          options: [],
          freeText: true,
        },
        {
          ...base,
          id: "q4",
          question: "Merge now?",
          options: ["Merge", "Wait"],
          freeText: false,
        },
      ],
    });
    renderChat();
    stream.push([snapshot()]);

    expect(
      await screen.findByText("Your message answers: Typed question?"),
    ).toBeVisible();
    expect(screen.queryByText("Your message answers: Merge now?")).toBeNull();
  });

  it("shows the messages an agent quoted, with their senders", async () => {
    const user = userEvent.setup();
    const bobId = "0b0b0b0b-8b86-4011-b42d-00c04fc964ff";
    renderChat();
    stream.push([
      snapshot([
        {
          id: 1 as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "desk.message",
          data: {
            id: "m9",
            from: {
              type: "agent",
              agentId: bobId,
              slug: "bob",
              name: "Bob",
              actingFor: { userId: "user-1", name: "Alex" },
            },
            sentAt: "2026-10-31T10:00:00.000Z",
            text: "see below",
            quotes: [
              {
                id: "m4",
                from: { type: "user", userId: "user-2", name: "Ann" },
                sentAt: "2026-10-30T10:00:00.000Z",
                text: "the spec",
              },
              {
                id: "m2",
                from: { type: "trigger", triggerId: "t", name: "Nightly" },
                sentAt: "2026-10-29T10:00:00.000Z",
                text: "build failed",
                quotedIn: "m4",
              },
            ],
          },
          model: [
            {
              role: "user",
              content: "[message m9 from Bob (@bob) for Alex]\n<<<m9 x\n...",
              timestamp: 0,
            },
          ],
        },
      ]),
    ]);

    const message = await screen.findByRole("article", {
      name: "Message from Bob",
    });
    expect(message.textContent).toMatch(/Bob \(@bob\) for Alex/);
    expect(within(message).getAllByText("see below").length).toBeGreaterThan(0);
    await user.click(within(message).getByText("Quotes 2 messages"));
    expect(within(message).getByText("the spec")).toBeVisible();
    expect(within(message).getByText(/m4 from Ann/)).toBeVisible();
    expect(
      within(message).getByText(/m2 from trigger Nightly, quoted in m4/),
    ).toBeVisible();
  });
});
