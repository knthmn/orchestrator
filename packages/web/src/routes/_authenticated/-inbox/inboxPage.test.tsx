import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { OpenQuestionDto } from "@/definitions/question.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: { openQuestions: vi.fn(), send: vi.fn(), questions: vi.fn() },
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
    hash,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    hash?: string;
  }) => (
    <a href={`#${hash ?? ""}`} {...props}>
      {children}
    </a>
  ),
}));

const { InboxPage } = await import("./InboxPage");

const ROOT = "00000000-0000-4000-8000-000000000001";
const TEAM = "00000000-0000-4000-8000-000000000002";

const question = (
  id: string,
  agentName: string,
  scopeId: string,
): OpenQuestionDto => ({
  id,
  agentId: `6f9619ff-8b86-4011-b42d-00c04fc964${id.slice(1).padStart(2, "0")}`,
  agentName,
  agentSlug: agentName.toLowerCase(),
  scopeId,
  question: `${agentName} asks: go ahead?`,
  options: ["Yes", "No"],
  freeText: true,
  quotes: [],
  askedAt: new Date("2026-11-24T10:00:00Z"),
  state: "open",
  answeredBy: null,
  answer: null,
  closedAt: null,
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
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [question("q2", "Merger", TEAM), question("q1", "Lead", ROOT)],
      total: 2,
    });
    fake.client.desks.send.mockResolvedValue({
      submissionId: 1,
      messageId: "m9",
    });
  });

  it("lists open questions across agents and answers one in place", async () => {
    const user = userEvent.setup();
    renderInbox();

    expect(await screen.findByText("2 open questions")).toBeVisible();
    const [first] = screen.getAllByRole("listitem") as [HTMLElement];
    expect(within(first).getByText("Merger (@merger)")).toBeVisible();
    expect(
      within(first).getByRole("link", { name: "Open the desk of Merger" }),
    ).toHaveAttribute("href", "#q2");

    await user.click(within(first).getByRole("button", { name: "Yes" }));

    expect(fake.client.desks.send).toHaveBeenCalledWith(
      expect.objectContaining({ answers: "q2", content: "Yes" }),
      expect.anything(),
    );
    expect(fake.client.desks.openQuestions.mock.calls.length).toBeGreaterThan(
      1,
    );
  });

  it("narrows the list to a scope and the scopes below it", async () => {
    renderInbox("team");

    expect(await screen.findByText("1 open question")).toBeVisible();
    expect(screen.getByText("Merger (@merger)")).toBeVisible();
    expect(screen.queryByText("Lead (@lead)")).toBeNull();
  });

  it("keeps a late answer's text and who answered first after the question leaves the list", async () => {
    const user = userEvent.setup();
    fake.client.desks.send.mockRejectedValue(
      new ORPCError("QUESTION_CLOSED", {
        defined: true,
        data: { state: "answered", answeredBy: "Ben" },
      }),
    );
    fake.client.desks.questions.mockResolvedValue({
      questions: [
        {
          ...question("q2", "Merger", TEAM),
          state: "answered",
          answeredBy: "Ben",
          answer: "No",
          closedAt: new Date("2026-11-24T10:05:00Z"),
        },
      ],
    });
    renderInbox();
    const [first] = (await screen.findAllByRole("listitem")) as [HTMLElement];
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [question("q1", "Lead", ROOT)],
      total: 1,
    });

    await user.type(within(first).getByLabelText("Your answer"), "Go");
    await user.click(within(first).getByRole("button", { name: "Answer" }));

    expect(
      await screen.findByText(
        "Ben answered this question first. Your text is still in the box.",
      ),
    ).toBeVisible();
    expect(await screen.findByText("1 open question")).toBeVisible();
    const kept = screen.getAllByRole("listitem")[0] as HTMLElement;
    expect(
      await within(kept).findByText("Answered by Ben", { exact: false }),
    ).toBeVisible();
    expect(within(kept).getByText("Merger asks: go ahead?")).toBeVisible();
    expect(within(kept).getByLabelText("Your unsent answer")).toHaveValue("Go");

    await user.click(
      within(kept).getByRole("button", { name: "Remove from the inbox" }),
    );
    expect(screen.queryByText("Merger asks: go ahead?")).toBeNull();
    expect(
      screen.getByRole("listitem", { name: "Question from Lead" }),
    ).toHaveFocus();
  });

  it("shows no answer controls on a closed row until its state loads", async () => {
    const user = userEvent.setup();
    fake.client.desks.send.mockReturnValue(new Promise(() => {}));
    fake.client.desks.questions.mockReturnValue(new Promise(() => {}));
    renderInbox();
    const [first] = (await screen.findAllByRole("listitem")) as [HTMLElement];
    await user.type(within(first).getByLabelText("Your answer"), "Go");
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [question("q1", "Lead", ROOT)],
      total: 1,
    });

    expect(
      await screen.findByText("1 open question", undefined, { timeout: 7000 }),
    ).toBeVisible();
    const kept = screen.getAllByRole("listitem")[0] as HTMLElement;
    expect(
      within(kept).getByText("The state of this question is not loaded."),
    ).toBeVisible();
    expect(within(kept).queryByRole("button", { name: "Yes" })).toBeNull();
    expect(
      within(kept).queryByRole("button", { name: "Remove from the inbox" }),
    ).toBeNull();
  }, 10_000);

  it("drops a row nobody touched when it is answered elsewhere", async () => {
    renderInbox();
    expect(await screen.findByText("2 open questions")).toBeVisible();
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [question("q1", "Lead", ROOT)],
      total: 1,
    });

    expect(
      await screen.findByText("1 open question", undefined, { timeout: 7000 }),
    ).toBeVisible();
    expect(screen.queryByText("Merger (@merger)")).toBeNull();
  }, 10_000);

  it("says when the scope in the link does not exist instead of showing everything", async () => {
    renderInbox("gone");

    expect(
      await screen.findByText(
        "There is no scope gone. Choose a scope or show all scopes.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("counts every open question and says when only the newest are shown", async () => {
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [question("q2", "Merger", TEAM), question("q1", "Lead", ROOT)],
      total: 250,
    });
    renderInbox();

    expect(await screen.findByText("250 open questions")).toBeVisible();
    expect(screen.getByText("Only the newest 200 are listed.")).toBeVisible();
  });

  it("says when nothing waits", async () => {
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [],
      total: 0,
    });
    renderInbox();
    expect(await screen.findByText("No open questions.")).toBeVisible();
  });
});
