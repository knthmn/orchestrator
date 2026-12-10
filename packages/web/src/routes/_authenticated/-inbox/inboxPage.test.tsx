import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AttentionEntryDto } from "@/definitions/attention.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: { attention: vi.fn(), send: vi.fn() },
    scopes: { list: vi.fn() },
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
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    params: { agentId: string };
  }) => (
    <a href={`/agents/${params.agentId}`} {...props}>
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
  agentSlug: agentName.toLowerCase(),
  scopeId,
  reason: `${agentName} needs the **openai** key.`,
  since: new Date("2026-12-01T09:00:00Z"),
  updatedAt: new Date("2026-12-01T09:00:00Z"),
  lastReply: null,
  ...extra,
});

function renderInbox(scope?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <InboxPage scope={scope} onScopeChange={() => {}} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("InboxPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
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
          lastReply: { name: "Ann", at: new Date("2026-12-01T09:30:00Z") },
        }),
      ],
    });
    fake.client.desks.send.mockResolvedValue({
      submissionId: 1,
      messageId: "m9",
    });
  });

  it("lists agents that need attention with their reason, the last reply and a link to the desk", async () => {
    renderInbox();

    expect(await screen.findByText("2 agents need attention")).toBeVisible();
    const lead = screen.getByRole("listitem", { name: "Lead needs attention" });
    const merger = screen.getByRole("listitem", {
      name: "Merger needs attention",
    });
    expect(within(lead).getByText("Lead (@lead)")).toBeVisible();
    expect(within(lead).getByText("openai")).toBeVisible();
    expect(within(lead).queryByText(/replied/)).toBeNull();
    expect(within(merger).getByText(/^Ann replied /)).toBeVisible();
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
    renderInbox("team");

    expect(await screen.findByText("1 agent needs attention")).toBeVisible();
    expect(screen.getByText("Merger (@merger)")).toBeVisible();
    expect(screen.queryByText("Lead (@lead)")).toBeNull();
  });

  it("says when the scope in the link does not exist instead of showing everything", async () => {
    renderInbox("gone");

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
});
