import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AttentionEntryDto } from "@/definitions/attention.defn";
import { DeskSendInput } from "@/definitions/desk.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: { attention: vi.fn(), send: vi.fn() },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    params?: { agentId?: string; scope?: string };
    to: string;
  }) => (
    <a
      href={
        params?.agentId === undefined
          ? params?.scope === undefined
            ? to
            : `/scopes/${params.scope}`
          : `/agents/${params.agentId}`
      }
      {...props}
    >
      {children}
    </a>
  ),
}));

const { InboxPage } = await import("./InboxPage");

const ROOT = "00000000-0000-4000-8000-000000000001";
const TEAM = "00000000-0000-4000-8000-000000000002";

const entry = (
  n: number,
  agentName: string,
  scopeId: string,
  extra: Partial<AttentionEntryDto> = {},
): AttentionEntryDto => ({
  agentId: `6f9619ff-8b86-4011-b42d-00c04fc964${String(n).padStart(2, "0")}`,
  agentName,
  scopeId,
  reason: `${agentName} needs the **openai** key.`,
  since: new Date("2026-12-01T09:00:00Z"),
  updatedAt: new Date("2026-12-01T09:00:00Z"),
  lastMessage: null,
  lastReply: null,
  ...extra,
});

function renderInbox(scope: string[] = []) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <InboxPage scope={scope} onScopeChange={() => {}} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...rendered, queryClient };
}

describe("InboxPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({
      agents: [],
      machines: [],
      activity: [],
    });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        {
          id: ROOT,
          parentId: null,
          slug: "organization",
          name: "Organization",
          createdAt: new Date(0),
        },
        {
          id: TEAM,
          parentId: ROOT,
          slug: "team",
          name: "Team",
          createdAt: new Date(0),
        },
      ],
    });
    fake.client.desks.attention.mockResolvedValue({
      entries: [
        entry(1, "Lead", ROOT),
        entry(2, "Merger", TEAM, {
          lastMessage: {
            text: "The last visible answer.",
            at: new Date("2026-12-01T09:20:00Z"),
          },
          lastReply: { name: "Ann", at: new Date("2026-12-01T09:30:00Z") },
        }),
      ],
    });
    fake.client.desks.send.mockResolvedValue({
      submissionId: 1,
      messageId: "m9",
    });
  });

  it("bounds long reason and last-message content without remounting a reply draft", async () => {
    const text =
      "Long synthetic response with complete details available on expansion. ".repeat(
        25,
      );
    fake.client.desks.attention.mockResolvedValue({
      entries: [
        entry(1, "Lead", ROOT, {
          reason: text,
          lastMessage: { text, at: new Date() },
        }),
      ],
    });
    renderInbox();
    const row = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });
    const reply = within(row).getByRole("textbox", {
      name: "Reply on the desk of Lead",
    });
    const user = userEvent.setup();
    await user.type(reply, "Keep this draft");
    const expand = within(row).getByRole("button", {
      name: "Show the whole message",
    });
    const id = expand.getAttribute("aria-controls");
    const preview = document.getElementById(id ?? "");
    expect(preview).toHaveAttribute("inert");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview).toHaveClass("max-h-24");
    await user.click(expand);
    expect(preview).not.toHaveAttribute("inert");
    expect(preview).toHaveAttribute("aria-hidden", "false");
    expect(preview).not.toHaveClass("max-h-24");
    expect(reply).toHaveValue("Keep this draft");
    await user.click(within(row).getByRole("button", { name: "Show less" }));
    expect(
      within(row).getByRole("textbox", { name: "Reply on the desk of Lead" }),
    ).toBe(reply);
    expect(reply).toHaveValue("Keep this draft");
    expect(preview).toHaveAttribute("inert");
    expect(
      within(row).getByRole("button", { name: "Show the whole reason" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("lists agents that need attention with their reason, the last reply and a link to the desk", async () => {
    renderInbox();

    expect(await screen.findByText("2 agents need attention")).toBeVisible();
    const lead = screen.getByRole("listitem", { name: "Lead needs attention" });
    const merger = screen.getByRole("listitem", {
      name: "Merger needs attention",
    });
    expect(within(lead).getByText("Lead")).toBeVisible();
    expect(within(lead).getByText("openai")).toBeVisible();
    expect(within(lead).queryByText(/replied/)).toBeNull();
    expect(within(merger).getByText(/^Ann replied/)).toBeVisible();
    expect(within(merger).getByText("The last visible answer.")).toBeVisible();
    expect(
      within(lead).getByRole("link", { name: "Open the desk of Lead" }),
    ).toHaveAttribute("href", `/agents/${entry(1, "Lead", ROOT).agentId}`);
  });

  it("sends a reply as an ordinary desk message and keeps the row", async () => {
    const user = userEvent.setup();
    renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });

    await user.type(
      within(lead).getByLabelText("Reply on the desk of Lead"),
      "Entered it.",
    );
    await user.click(within(lead).getByRole("button", { name: "Send" }));

    expect(fake.client.desks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: entry(1, "Lead", ROOT).agentId,
        content: "Entered it.",
      }),
      expect.anything(),
    );
    expect(
      await within(lead).findByText("Sent to the desk of Lead."),
    ).toBeVisible();
    expect(
      within(lead).getByLabelText("Reply on the desk of Lead"),
    ).toHaveValue("");
    expect(
      screen.getByRole("listitem", { name: "Lead needs attention" }),
    ).toBeVisible();
  });

  it("asks for a reply on an empty send and puts focus on the box", async () => {
    const user = userEvent.setup();
    renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });

    await user.click(within(lead).getByRole("button", { name: "Send" }));

    const box = within(lead).getByLabelText("Reply on the desk of Lead");
    expect(within(lead).getByText("Write a reply first.")).toBeVisible();
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveAccessibleDescription("Write a reply first.");
    expect(fake.client.desks.send).not.toHaveBeenCalled();
  });

  it("keeps the reply when it could not be sent", async () => {
    const user = userEvent.setup();
    fake.client.desks.send.mockRejectedValue(new Error("offline"));
    renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });

    await user.type(
      within(lead).getByLabelText("Reply on the desk of Lead"),
      "Entered it.",
    );
    await user.click(within(lead).getByRole("button", { name: "Send" }));

    expect(
      await within(lead).findByText("The reply was not sent. Try again."),
    ).toBeVisible();
    expect(
      within(lead).getByLabelText("Reply on the desk of Lead"),
    ).toHaveValue("Entered it.");
  });

  it("narrows the list to a scope and the scopes below it", async () => {
    renderInbox(["team"]);

    expect(await screen.findByText("1 agent needs attention")).toBeVisible();
    expect(screen.getByText("Merger")).toBeVisible();
    expect(screen.queryByText("Lead")).toBeNull();
  });

  it("says when the scope in the link does not exist instead of showing everything", async () => {
    renderInbox(["gone"]);

    expect(
      await screen.findByText(
        "There is no scope gone. Choose a scope or show all scopes.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("says when nobody needs attention", async () => {
    fake.client.desks.attention.mockResolvedValue({ entries: [] });
    renderInbox();
    expect(await screen.findByText("No agent needs attention.")).toBeVisible();
  });
  it("groups scopes by their oldest request and sorts requests oldest first", async () => {
    fake.client.desks.attention.mockResolvedValue({
      entries: [
        entry(1, "Newer", ROOT, { since: new Date("2026-12-02T10:00:00Z") }),
        entry(2, "Oldest", TEAM, { since: new Date("2026-12-01T08:00:00Z") }),
        entry(3, "Older", ROOT, { since: new Date("2026-12-01T09:00:00Z") }),
      ],
    });
    renderInbox();
    await screen.findByText("3 agents need attention");
    expect(
      screen
        .getAllByRole("listitem")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual([
      "Oldest needs attention",
      "Older needs attention",
      "Newer needs attention",
    ]);
    expect(screen.getByRole("heading", { name: /Team\s*1/ })).toBeVisible();
  });

  it("offers Retry on a failed inbox load", async () => {
    fake.client.desks.attention.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    renderInbox();
    expect(
      await screen.findByText("The inbox could not be loaded."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("2 agents need attention")).toBeVisible();
  });

  it("retries the same reply idempotently without clearing attention", async () => {
    fake.client.desks.send.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });
    await user.type(
      within(lead).getByLabelText("Reply on the desk of Lead"),
      "Credential ready",
    );
    await user.click(within(lead).getByRole("button", { name: "Send" }));
    await user.click(
      await within(lead).findByRole("button", { name: "Retry" }),
    );
    await within(lead).findByText("Sent to the desk of Lead.");
    expect(fake.client.desks.send.mock.calls[0]?.[0]).toEqual(
      fake.client.desks.send.mock.calls[1]?.[0],
    );
    expect(lead).toBeVisible();
  });
  it("keeps a focused draft through a failed background refresh and Retry", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });
    const box = within(lead).getByLabelText("Reply on the desk of Lead");
    await user.type(box, "Keep this unsent reply");
    fake.client.desks.attention.mockRejectedValueOnce(new Error("offline"));
    await queryClient.invalidateQueries();
    expect(
      await screen.findByText("The inbox could not be loaded."),
    ).toBeVisible();
    expect(box).toHaveValue("Keep this unsent reply");
    expect(box).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("2 agents need attention")).toBeVisible();
    expect(
      within(lead).getByLabelText("Reply on the desk of Lead"),
    ).toHaveValue("Keep this unsent reply");
  });
  it("sends an edited reply rather than the old text when Retry is clicked", async () => {
    fake.client.desks.send.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    renderInbox();
    const lead = await screen.findByRole("listitem", {
      name: "Lead needs attention",
    });
    const box = within(lead).getByLabelText("Reply on the desk of Lead");
    await user.type(box, "Original reply");
    await user.click(within(lead).getByRole("button", { name: "Send" }));
    await within(lead).findByRole("button", { name: "Retry" });
    await user.clear(box);
    await user.type(box, "Updated reply");
    await user.click(within(lead).getByRole("button", { name: "Retry" }));
    await within(lead).findByText("Sent to the desk of Lead.");
    const original = DeskSendInput.parse(
      fake.client.desks.send.mock.calls[0]?.[0],
    );
    const updated = DeskSendInput.parse(
      fake.client.desks.send.mock.calls[1]?.[0],
    );
    expect(updated.content).toBe("Updated reply");
    expect(updated.requestId).not.toBe(original.requestId);
  });
});
