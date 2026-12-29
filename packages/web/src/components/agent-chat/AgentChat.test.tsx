import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { EntryRecord, LiveState } from "@earendil-works/pi-durable";
import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { DeskQueuedMessage, DeskUpdate } from "@/definitions/desk.defn";

import type { AgentChatHandle } from "./AgentChat";
import { useViewLevel } from "./useViewLevel";

const fake = vi.hoisted(() => ({
  client: {
    desks: {
      updates: vi.fn(),
      history: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      subagents: vi.fn(),
      agentAttention: vi.fn(),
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
const { useDeskChat } = await import("@/hooks/useDeskChat");

const api = fake.client.desks;
const LEAD_ID = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

function eventStream() {
  const batches: DeskUpdate[] = [];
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
    push(batch: DeskUpdate) {
      batches.push(batch);
      wake();
    },
  };
}

const running = (inputs: number[] = []): LiveState =>
  ({ run: { taskId: 1, inputs, turns: 0 } }) as unknown as LiveState;

const snapshot = (
  entries: EntryRecord[] = [],
  isRunning = false,
  queue: DeskQueuedMessage[] = [],
  hasEarlier = false,
): DeskUpdate => ({
  reset: true,
  replace: true,
  hasEarlier,
  entries,
  live: isRunning ? running() : {},
  queue,
});

const change = (
  entries: EntryRecord[] = [],
  live: LiveState = {},
  queue: DeskQueuedMessage[] = [],
): DeskUpdate => ({
  reset: false,
  replace: false,
  hasEarlier: false,
  entries,
  live,
  queue,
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

function ChatHarness({
  defaultLevel,
  onMakeDefaultView,
}: {
  defaultLevel?: "people" | "team" | "all" | undefined;
  onMakeDefaultView: (level: "people" | "team" | "all") => Promise<unknown>;
}) {
  const chat = useDeskChat(LEAD_ID, "user-1");
  const handle = useRef<AgentChatHandle>(null);
  const view = useViewLevel(LEAD_ID, defaultLevel ?? "team");
  return (
    <>
      <p>
        {`Shown: ${view.level}`}
        {view.level === (defaultLevel ?? "team") ? ", default" : ""}
      </p>
      {(["people", "team", "all"] as const).map((level) => (
        <button
          key={level}
          type="button"
          onClick={() => {
            handle.current?.chooseView(level);
          }}
        >{`Show ${level}`}</button>
      ))}
      <button
        type="button"
        onClick={() => {
          handle.current?.makeDefaultView(view.level);
        }}
      >
        Make default
      </button>
      <AgentChat
        ref={handle}
        chat={chat}
        agentId={LEAD_ID}
        agentName="Lead"
        onMakeDefaultView={onMakeDefaultView}
        makingDefaultView={false}
        {...(defaultLevel === undefined ? {} : { defaultLevel })}
      />
    </>
  );
}

function renderChat(
  defaultLevel?: "people" | "team" | "all",
  onMakeDefaultView: (
    level: "people" | "team" | "all",
  ) => Promise<unknown> = () => Promise.resolve(),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ChatHarness
          defaultLevel={defaultLevel}
          onMakeDefaultView={onMakeDefaultView}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("AgentChat", () => {
  let stream: ReturnType<typeof eventStream>;

  beforeEach(() => {
    vi.resetAllMocks();
    stream = eventStream();
    api.updates.mockResolvedValue(stream.iterator);
    api.stop.mockResolvedValue({ withdrawn: [] });
    api.agentAttention.mockResolvedValue(null);
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [{ id: "scope-web", name: "Web team", slug: "web" }],
    });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  it("sends a message and shows it once the desk has it", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8 });
    renderChat("all");
    stream.push(snapshot());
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

    stream.push(
      change([deskMessage(7, "hello")], {
        ...running([8]),
        generation: { attempt: 1, message: answer("**Hi** there") },
      } as LiveState),
    );

    expect(await within(conversation).findByText("Hi")).toHaveProperty(
      "tagName",
      "STRONG",
    );
    expect(within(conversation).queryByText("Sending")).toBeNull();
    expect(within(conversation).getAllByText("hello")).toHaveLength(1);
    expect(
      within(conversation).getByRole("button", { name: "Ann" }),
    ).toBeVisible();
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
    stream.push(snapshot());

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
    stream.push(snapshot());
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
    stream.push(snapshot());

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
      stream.push(snapshot());

      await user.type(screen.getByLabelText("Your message"), "one{Enter}two");

      expect(screen.getByLabelText("Your message")).toHaveValue("one\ntwo");
      expect(api.send).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers to steer or queue only while an answer runs", async () => {
    renderChat();
    stream.push(snapshot());
    expect(await screen.findByPlaceholderText("Write a message")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Queue for after this answer" }),
    ).toBeNull();

    stream.push(snapshot([deskMessage(7, "one")], true));

    expect(await screen.findByPlaceholderText("Write a message")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Send now, read after the current step",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Queue for after this answer" }),
    ).toBeVisible();
  });

  it("steers with Enter and queues a follow-up with the queue button", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 10 });
    renderChat();
    stream.push(snapshot([deskMessage(7, "one")], true));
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
    stream.push(snapshot([deskMessage(7, "one")], true));
    const queue = await screen.findByRole("button", {
      name: "Queue for after this answer",
    });
    queue.focus();
    expect(queue).toHaveFocus();

    stream.push(change());

    await vi.waitFor(() => {
      expect(screen.getByLabelText("Your message")).toHaveFocus();
    });
    expect(
      screen.queryByRole("button", { name: "Queue for after this answer" }),
    ).toBeNull();
  });

  it("leaves focus alone when the answer ends after the user moved away", async () => {
    renderChat();
    stream.push(snapshot([deskMessage(7, "one")], true));
    const queue = await screen.findByRole("button", {
      name: "Queue for after this answer",
    });
    queue.focus();
    queue.blur();

    stream.push(change());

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
    stream.push(snapshot([deskMessage(7, "one")], true));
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
    stream.push(
      snapshot([deskMessage(7, "one")], true, [
        { submissionId: 10, text: "use tmp", delivery: "steer" },
        { submissionId: 11, text: "then open a PR", delivery: "followUp" },
      ]),
    );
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
        {
          submissionId: 12,
          text: "external",
          data: {
            ...sentBy("user-1"),
            from: {
              type: "external",
              integrationId: "i1",
              kind: "github",
              externalUser: { id: "42" },
              human: { userId: "user-1", name: "Ann" },
              objectRef: "org/app#2",
              eventKind: "comment",
              linked: { link: "link", context: "source" },
            },
          },
        },
      ],
    });
    renderChat();
    stream.push(
      snapshot([deskMessage(7, "one")], true, [
        { submissionId: 10, text: "two", delivery: "followUp" },
      ]),
    );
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
    stream.push(snapshot([deskMessage(7, "one")], true));
    const conversation = screen.getByRole("list", { name: "Conversation" });
    await within(conversation).findByText("one");

    await user.type(screen.getByLabelText("Your message"), "two{Enter}");
    await vi.waitFor(() => {
      expect(api.send).toHaveBeenCalled();
    });
    stream.push(
      change([], running(), [
        { submissionId: 10, text: "two", delivery: "followUp" },
      ]),
    );

    expect(
      await within(conversation).findByText("Queued as a follow-up"),
    ).toBeVisible();
    expect(within(conversation).getAllByText("two")).toHaveLength(1);
    expect(within(conversation).queryByText("Sending")).toBeNull();
  });

  it("shows only linked requests as user bubbles in People and separates provider context", async () => {
    renderChat("people");
    const from = {
      type: "external" as const,
      integrationId: "i1",
      kind: "github",
      externalUser: { id: "42" },
      human: { userId: "user-1", name: "Ann" },
      objectRef: "org/app#2",
      eventKind: "comment",
    };
    const sentAt = "2026-10-31T10:00:00.000Z";
    stream.push(
      snapshot([
        {
          ...deskMessage(7, "Just data"),
          data: { id: "m7", text: "Just data", sentAt, from },
        },
        {
          ...deskMessage(8, "Merge #2"),
          data: {
            id: "m8",
            text: "Merge #2",
            sentAt,
            from: { ...from, linked: { link: "link", context: "Merge #3" } },
          },
        },
      ]),
    );
    expect(await screen.findByText("Merge #2")).toBeVisible();
    expect(screen.getByText("Ann via GitHub")).toBeVisible();
    expect(screen.queryByText("Just data")).toBeNull();
    expect(screen.getByText("Merge #3")).not.toBeVisible();
    await userEvent.click(screen.getByText("Integration context"));
    expect(screen.getByText("Merge #3")).toBeVisible();
  });

  it("names a linked sender without marking the person unknown", async () => {
    renderChat();
    stream.push(
      snapshot([
        {
          ...deskMessage(8, "ready"),
          data: {
            id: "m8",
            text: "ready",
            sentAt: "2026-10-31T10:00:00.000Z",
            quotes: [],
            from: {
              type: "external",
              integrationId: "i1",
              triggerId: "t1",
              kind: "notion",
              externalUser: { id: "42" },
              human: { userId: "user-1", name: "Ann (ann@example.com)" },
              objectRef: "page:1",
              eventKind: "comment",
            },
          },
        },
      ]),
    );
    const message = await screen.findByRole("article", {
      name: "Message from Ann (ann@example.com) via Notion",
    });
    expect(message).toHaveTextContent("Ann (ann@example.com) via Notion");
    expect(message).not.toHaveTextContent("External");
  });

  it("shows a waiting message from an external user apart from the user's own", async () => {
    renderChat();
    stream.push(
      snapshot([deskMessage(7, "one")], true, [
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
      ]),
    );
    const message = await screen.findByRole("article", {
      name: "Message from external user mallory (42) via GitHub",
    });
    expect(within(message).getByText("please merge")).toBeVisible();
    expect(within(message).getByText("Queued as a follow-up")).toBeVisible();
  });

  it("connects again after the stream ends and starts from the new snapshot", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8 });
    const second = eventStream();
    api.updates
      .mockResolvedValueOnce(
        (async function* () {
          yield snapshot();
          await new Promise((resolve) => setTimeout(resolve, 50));
        })(),
      )
      .mockResolvedValueOnce(second.iterator);
    renderChat();
    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");

    expect(
      await screen.findByText("Connection lost. Reconnecting."),
    ).toBeVisible();
    second.push(snapshot([deskMessage(7, "hello")]));

    const conversation = screen.getByRole("list", { name: "Conversation" });
    await vi.waitFor(() => {
      expect(api.updates).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(within(conversation).queryByText("Sending")).toBeNull();
      expect(within(conversation).getByText("hello")).toBeVisible();
    });
    expect(screen.queryByText("Connection lost. Reconnecting.")).toBeNull();
  });

  it("shows answer images as links and answer headings below the page", async () => {
    renderChat("all");
    stream.push({
      ...snapshot(),
      live: {
        ...running(),
        generation: {
          attempt: 1,
          message: answer("# Title\n\n![logo](https://example.com/x.png)"),
        },
      } as LiveState,
    });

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
    const status = () =>
      screen
        .getAllByRole("status")
        .find(
          (item) => item.getAttribute("aria-label") === null,
        ) as HTMLElement;
    const entry = (id: number, stopReason: "stop" | "aborted") => ({
      id: id as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "pi.assistant",
      model: [{ ...answer("Done"), stopReason }],
    });
    const runAndEnd = (update: DeskUpdate) => {
      stream.push(change([], running()));
      stream.push(update);
    };
    stream.push(snapshot([deskMessage(7, "one")]));
    await screen.findByText("one");
    expect(status()).toHaveTextContent("");

    runAndEnd(change([entry(8, "stop")]));
    await vi.waitFor(() => {
      expect(status()).toHaveTextContent("Answer finished");
    });

    runAndEnd(change([entry(9, "aborted")]));
    await vi.waitFor(() => {
      expect(status()).toHaveTextContent("Answer stopped");
    });

    runAndEnd(
      change([], {
        runFailure: { taskId: 3, inputs: [10], reason: "no_model" },
      } as unknown as LiveState),
    );
    await screen.findByRole("alert");
    expect(status()).toHaveTextContent("");
  });

  it("explains a pool with no available model", async () => {
    renderChat();
    stream.push(snapshot([], true));
    stream.push(
      change([], {
        runFailure: { taskId: 3, inputs: [8], reason: "no_model" },
      } as unknown as LiveState),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "the agent’s model pool has no available model",
    );
    expect(within(alert).getByRole("link", { name: "Models" })).toHaveAttribute(
      "href",
      "/settings/models",
    );
  });

  it("says when a message is not sent because the agent is archived", async () => {
    const user = userEvent.setup();
    api.send.mockRejectedValue(
      new ORPCError("AGENT_ARCHIVED", { defined: true }),
    );
    renderChat();
    stream.push(snapshot());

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
    stream.push(snapshot());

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
    stream.push(snapshot([deskMessage(7, "one")], true));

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
      agents: [
        { id: bobId, scopeId: "scope-web", address: "0b0b0b", name: "Bob" },
      ],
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
          arguments: { to: bobId.toUpperCase(), text: "please review" },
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
    stream.push(
      snapshot(
        [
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
              from: { type: "agent", agentId: bobId, name: "Bob" },
              sentAt: "2026-10-31T10:00:00.000Z",
              prefix: "[message from Bob (#0b0b0b)]",
            },
            model: [
              {
                role: "user",
                content:
                  "[message from Bob (#0b0b0b)]\n\nlooks good\nsecond line",
                timestamp: 0,
              },
            ],
          },
        ],
        false,
        [
          {
            submissionId: 9,
            text: "one more thing",
            delivery: "followUp",
            data: {
              from: { type: "agent", agentId: bobId, name: "Bob" },
              sentAt: "2026-10-31T10:01:00.000Z",
              prefix: "[message from Bob (#0b0b0b)]",
            },
          },
        ],
      ),
    );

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
      name: "Message from Bob @ Web team",
    });
    expect(messages).toHaveLength(2);
    const [received, waiting] = messages as [HTMLElement, HTMLElement];
    expect(
      within(received).getByRole("link", { name: "Bob @ Web team" }),
    ).toBeVisible();
    expect(within(received).getByText(/second line/)).not.toBeVisible();
    await user.click(within(received).getByText("looks good"));
    expect(within(received).getByText(/second line/)).toBeVisible();
    expect(within(waiting).getByText("Queued as a follow-up")).toBeVisible();
  });

  it("shows the current name of an agent that sent a message before a rename", async () => {
    const bobId = "0b0b0b0b-8b86-4011-b42d-00c04fc964ff";
    fake.client.agents.list.mockResolvedValue({
      agents: [
        { id: bobId, scopeId: "scope-web", address: "0b0b0b", name: "Robert" },
      ],
    });
    renderChat();
    stream.push(
      snapshot([
        {
          id: 1 as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "desk.message",
          data: {
            from: { type: "agent", agentId: bobId, name: "Bob" },
            sentAt: "2026-10-31T10:00:00.000Z",
            prefix: "[message from Bob (@bob)]",
          },
          model: [
            {
              role: "user",
              content: "[message from Bob (@bob)]\n\nold note",
              timestamp: 0,
            },
          ],
        },
      ]),
    );

    const message = await screen.findByRole("article", {
      name: "Message from Robert @ Web team",
    });
    expect(
      within(message).getByRole("link", { name: "Robert @ Web team" }),
    ).toBeVisible();
  });
  it("shows the messages an agent quoted, with their senders", async () => {
    const user = userEvent.setup();
    const bobId = "0b0b0b0b-8b86-4011-b42d-00c04fc964ff";
    fake.client.agents.list.mockResolvedValue({
      agents: [{ id: bobId, scopeId: "scope-web", name: "Bob" }],
    });
    renderChat();
    stream.push(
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
              name: "Bob",
              actingFor: { userId: "user-1", name: "Alex (alex@example.com)" },
            },
            sentAt: "2026-10-31T10:00:00.000Z",
            text: "see below",
            quotes: [
              {
                id: "m4",
                from: {
                  type: "user",
                  userId: "user-2",
                  name: "Ann (ann@example.com)",
                },
                sentAt: "2026-10-30T10:00:00.000Z",
                text: "the spec",
              },
              {
                id: "m3",
                from: {
                  type: "user",
                  userId: "user-3",
                  name: "Ann (other@example.com)",
                },
                sentAt: "2026-10-29T12:00:00.000Z",
                text: "the update",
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
              content: "[message m9 from Bob (#0b0b0b) for Alex]\n<<<m9 x\n...",
              timestamp: 0,
            },
          ],
        },
      ]),
    );

    const message = await screen.findByRole("article", {
      name: "Message from Bob @ Web team",
    });
    expect(message.textContent).toContain(
      "Bob @ Web team for Alex (alex@example.com)",
    );
    expect(within(message).getAllByText("see below").length).toBeGreaterThan(0);
    await user.click(within(message).getByText("Quotes 3 messages"));
    expect(within(message).getByText("the spec")).toBeVisible();
    expect(message.textContent).toContain("m4 from Ann (ann@example.com)");
    expect(message.textContent).toContain("m3 from Ann (other@example.com)");
    expect(
      within(message).getByText(/m2 from trigger Nightly, quoted in m4/),
    ).toBeVisible();
  });

  it("focuses the composer background without stealing button actions", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8 });
    renderChat();
    stream.push(snapshot());
    const textbox = await screen.findByRole("textbox", {
      name: "Your message",
    });
    const group = textbox.closest("[data-slot=input-group]");
    if (!(group instanceof HTMLElement)) throw new Error("Composer missing");
    await user.click(group);
    expect(textbox).toHaveFocus();
    await user.type(textbox, "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(api.send).toHaveBeenCalled();
    const file = screen.getByLabelText("Files to attach");
    const click = vi.spyOn(file, "click");
    await user.click(screen.getByRole("button", { name: "Attach files" }));
    expect(click).toHaveBeenCalledOnce();
  });

  it("shows the desk at the agent's default level, folds the rest, and keeps a per-desk choice in the browser", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const step: EntryRecord = {
      id: 8 as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "pi.assistant",
      model: [
        {
          ...answer(""),
          content: [
            { type: "text", text: "Looking at the logs." },
            {
              type: "toolCall",
              id: "call-1",
              name: "bash",
              arguments: { command: "ls" },
            },
          ],
          stopReason: "toolUse",
        },
      ],
    };
    const reply: EntryRecord = {
      id: 9 as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "pi.assistant",
      model: [{ ...answer("All done."), stopReason: "stop" }],
    };
    const view = renderChat("people");
    stream.push(snapshot([deskMessage(7, "check it"), step, reply]));

    expect(await screen.findByText("All done.")).toBeVisible();
    expect(screen.queryByText("Looking at the logs.")).toBeNull();
    expect(screen.getByText("Shown: people, default")).toBeVisible();
    const fold = screen.getByRole("button", { name: /1 tool call/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");

    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Looking at the logs.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Shown: all")).toBeVisible();
    expect(screen.queryByRole("button", { name: /tool call/ })).toBeNull();

    view.unmount();
    stream = eventStream();
    api.updates.mockResolvedValue(stream.iterator);
    renderChat("people");
    stream.push(snapshot([deskMessage(7, "check it"), step, reply]));
    expect(await screen.findByText("Shown: all")).toBeVisible();
  });

  it("saves the shown view as the default and clears the browser's choice", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    let saved: "people" | "team" | "all" = "team";
    const save = vi.fn((level: "people" | "team" | "all") => {
      saved = level;
      return Promise.resolve();
    });
    const view = renderChat("team", save);
    stream.push(snapshot([deskMessage(7, "check it")]));
    expect(await screen.findByText("check it")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show all" }));
    await user.click(screen.getByRole("button", { name: "Make default" }));
    expect(save).toHaveBeenCalledWith("all");
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ComponentTestingProvider>
          <ChatHarness defaultLevel={saved} onMakeDefaultView={save} />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );
    await vi.waitFor(() => {
      expect(Object.keys(window.localStorage)).toEqual([]);
    });
    expect(screen.getByText("Shown: all, default")).toBeVisible();
  });

  it("says when the default view could not be saved and retries the view that failed", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const save = vi
      .fn<(level: "people" | "team" | "all") => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    renderChat("team", save);
    stream.push(snapshot([deskMessage(7, "check it")]));
    await user.click(await screen.findByRole("button", { name: "Show all" }));
    await user.click(screen.getByRole("button", { name: "Make default" }));
    expect(
      await screen.findByText("The default view could not be saved."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show people" }));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(save).toHaveBeenLastCalledWith("all");
    await vi.waitFor(() => {
      expect(
        screen.queryByText("The default view could not be saved."),
      ).toBeNull();
    });
  });

  it("loads earlier messages above the newest ones", async () => {
    const user = userEvent.setup();
    api.history.mockResolvedValue({
      entries: [deskMessage(3, "older")],
      hasEarlier: false,
    });
    renderChat();
    stream.push(snapshot([deskMessage(7, "newest")], false, [], true));
    await screen.findByText("newest");

    await user.click(
      screen.getByRole("button", { name: "Load earlier messages" }),
    );

    expect(await screen.findByText("older")).toBeVisible();
    expect(api.history).toHaveBeenCalledWith({ agentId: LEAD_ID, before: 7 });
    expect(
      screen.queryByRole("button", { name: "Load earlier messages" }),
    ).toBeNull();
  });

  it("stops showing a sent message as pending once it is in the conversation", async () => {
    const user = userEvent.setup();
    api.send.mockResolvedValue({ submissionId: 8, messageId: "m3" });
    renderChat();
    stream.push(snapshot());
    await screen.findByText(/No messages yet/);

    await user.type(screen.getByLabelText("Your message"), "hello{Enter}");
    const conversation = screen.getByRole("list", { name: "Conversation" });
    await vi.waitFor(() => {
      expect(api.send).toHaveBeenCalled();
    });
    stream.push(
      change([
        {
          ...deskMessage(7, "hello"),
          data: {
            id: "m3",
            from: { type: "user", userId: "user-1", name: "Ann" },
            sentAt: "2026-10-31T10:00:00.000Z",
          },
        },
      ]),
    );

    await vi.waitFor(() => {
      expect(within(conversation).queryByText("Sending")).toBeNull();
    });
    expect(within(conversation).getAllByText("hello")).toHaveLength(1);
  });
});
