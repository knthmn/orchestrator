import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { QuestionDto } from "@/definitions/question.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: { send: vi.fn(), questions: vi.fn(), openQuestions: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { QuestionCard } = await import("./QuestionCard");

const AGENT = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const question = (overrides: Partial<QuestionDto> = {}): QuestionDto => ({
  id: "q12",
  agentId: AGENT,
  question: "Skip the flaky test, or wait for a fix?",
  options: ["Skip it", "Wait for a fix"],
  freeText: true,
  quotes: [],
  askedAt: new Date("2026-11-24T10:42:00Z"),
  state: "open",
  answeredBy: null,
  answer: null,
  closedAt: null,
  ...overrides,
});

function renderCard(value: QuestionDto) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <QuestionCard
          agentId={AGENT}
          agentLabel="Implementer"
          question={value}
          fallbackText={value.question}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("QuestionCard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.desks.send.mockResolvedValue({
      submissionId: 1,
      messageId: "m5",
    });
  });

  it("answers with an option's text", async () => {
    const user = userEvent.setup();
    renderCard(question());

    await user.click(screen.getByRole("button", { name: "Wait for a fix" }));

    expect(fake.client.desks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: AGENT,
        answers: "q12",
        content: "Wait for a fix",
      }),
      expect.anything(),
    );
  });

  it("answers with typed text", async () => {
    const user = userEvent.setup();
    renderCard(question({ options: [] }));

    await user.type(screen.getByLabelText("Your answer"), "Skip it for now");
    await user.click(screen.getByRole("button", { name: "Answer" }));

    expect(fake.client.desks.send).toHaveBeenCalledWith(
      expect.objectContaining({ answers: "q12", content: "Skip it for now" }),
      expect.anything(),
    );
  });

  it("asks for text instead of sending an empty answer", async () => {
    const user = userEvent.setup();
    renderCard(question({ options: [] }));

    await user.click(screen.getByRole("button", { name: "Answer" }));

    expect(screen.getByText("Write an answer first.")).toBeVisible();
    expect(fake.client.desks.send).not.toHaveBeenCalled();
  });

  it("shows only buttons when free text is off", () => {
    renderCard(question({ freeText: false }));
    expect(screen.queryByLabelText("Your answer")).toBeNull();
    expect(screen.getByRole("button", { name: "Skip it" })).toBeVisible();
  });

  it("keeps the typed text and says who answered first", async () => {
    const user = userEvent.setup();
    fake.client.desks.send.mockRejectedValue(
      new ORPCError("QUESTION_CLOSED", {
        defined: true,
        status: 409,
        data: { state: "answered", answeredBy: "Ben" },
      }),
    );
    renderCard(question({ options: [] }));

    await user.type(screen.getByLabelText("Your answer"), "Skip it");
    await user.click(screen.getByRole("button", { name: "Answer" }));

    expect(
      await screen.findByText(
        "Ben answered this question first. Your text is still in the box.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Your answer")).toHaveValue("Skip it");
  });

  it("says who answered first without mentioning a text box after an option click", async () => {
    const user = userEvent.setup();
    fake.client.desks.send.mockRejectedValue(
      new ORPCError("QUESTION_CLOSED", {
        defined: true,
        status: 409,
        data: { state: "answered", answeredBy: "Ben" },
      }),
    );
    renderCard(question({ freeText: false }));

    await user.click(screen.getByRole("button", { name: "Skip it" }));

    expect(
      await screen.findByText("Ben answered this question first."),
    ).toBeVisible();
  });

  it("moves focus to the outcome once after answering", async () => {
    const user = userEvent.setup();
    const view = renderCard(question());
    await user.click(screen.getByRole("button", { name: "Skip it" }));
    await vi.waitFor(() => {
      expect(fake.client.desks.send).toHaveBeenCalled();
    });

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ComponentTestingProvider>
          <QuestionCard
            agentId={AGENT}
            agentLabel="Implementer"
            question={question({
              state: "answered",
              answeredBy: "Ann",
              answer: "Skip it",
              closedAt: new Date("2026-11-24T10:44:00Z"),
            })}
            fallbackText="x"
          />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Answered by Ann/)).toHaveFocus();
  });

  it("says when the state of a question is not loaded", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ComponentTestingProvider>
          <QuestionCard
            agentId={AGENT}
            agentLabel="Implementer"
            question={undefined}
            fallbackText="Old question?"
          />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );
    expect(
      screen.getByText("The state of this question is not loaded."),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows who answered and what, without controls", () => {
    renderCard(
      question({
        state: "answered",
        answeredBy: "Ann",
        answer: "Wait for a fix",
        closedAt: new Date("2026-11-24T10:44:00Z"),
      }),
    );
    const card = screen.getByRole("article", {
      name: "Question from Implementer",
    });
    expect(within(card).getByText(/Answered by Ann/)).toBeVisible();
    expect(within(card).getByText("Wait for a fix")).toBeVisible();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("says when the agent withdrew the question", () => {
    renderCard(question({ state: "withdrawn" }));
    expect(screen.getByText("Withdrawn by the agent")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
