import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: {
    reminders: { list: vi.fn(), cancel: vi.fn() },
    triggers: { list: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { triggerId: string };
  }) => <a href={`/triggers/${params.triggerId}`}>{children}</a>,
}));
const { AgentSchedule } = await import("./AgentSchedule");
const { useAgentSchedule } = await import("./useAgentSchedule");

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);
const reminder = (id: string, message: string, hours = 1) => ({
  id,
  message,
  dueAt: inHours(hours),
});
const trigger = (name: string, values: object = {}) => ({
  id: name,
  name,
  kind: "schedule",
  schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
  targets: [{ agentId: "me" }],
  paused: false,
  failing: false,
  done: false,
  nextRunAt: inHours(2),
  lastRunAt: null,
  lastRunStatus: null,
  ...values,
});

function Harness() {
  const schedule = useAgentSchedule("me");
  return (
    <>
      <p>Count {schedule.count}</p>
      <AgentSchedule schedule={schedule} />
    </>
  );
}

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <Harness />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );

describe("Schedule tab", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.reminders.list.mockResolvedValue({ reminders: [] });
    fake.client.triggers.list.mockResolvedValue({ triggers: [] });
  });

  it("shows the triggers that wake the agent, with failed and paused ones and without finished ones", async () => {
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger("failed", {
          failing: true,
          lastRunStatus: "failed",
          nextRunAt: null,
        }),
        trigger("paused", { paused: true }),
        trigger("later", { nextRunAt: inHours(5) }),
        trigger("sooner"),
        trigger("finished", { done: true }),
        trigger("other", { targets: [{ agentId: "someone" }] }),
        trigger("hook", { kind: "webhook", schedule: null }),
      ],
    });
    show();

    const section = await screen.findByRole("region", { name: "Triggers" });
    expect(
      within(section)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["sooner", "later", "failed", "paused"]);
    expect(within(section).getByText("Last run failed")).toBeVisible();
    expect(screen.getByText("Count 4")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  });

  it("shows a reminder in full and cancels it", async () => {
    const user = userEvent.setup();
    fake.client.reminders.list
      .mockResolvedValueOnce({ reminders: [reminder("r1", "Check the CI")] })
      .mockResolvedValue({ reminders: [] });
    fake.client.reminders.cancel.mockResolvedValue(undefined);
    show();

    await user.click(
      await screen.findByRole("button", { name: /Check the CI/ }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Reminder" });
    expect(within(dialog).getByText("Check the CI")).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "Cancel reminder" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(fake.client.reminders.cancel.mock.calls[0]?.[0]).toEqual({
      reminderId: "r1",
    });
    expect(await screen.findByText("Nothing scheduled.")).toBeVisible();
  });

  it("says that a delivered reminder can no longer be cancelled", async () => {
    const user = userEvent.setup();
    fake.client.reminders.list.mockResolvedValue({
      reminders: [reminder("r1", "Check the CI")],
    });
    fake.client.reminders.cancel.mockRejectedValue(
      new ORPCError("REMINDER_DELIVERED", { defined: true, status: 409 }),
    );
    show();

    await user.click(
      await screen.findByRole("button", { name: /Check the CI/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Cancel reminder" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already on the agent's desk",
    );
    expect(
      screen.queryByRole("button", { name: "Cancel reminder" }),
    ).toBeNull();
    expect(
      screen
        .getAllByRole("button", { name: "Close" })
        .some((button) => button === document.activeElement),
    ).toBe(true);
  });

  it("keeps focus on the pager at the last page", async () => {
    const user = userEvent.setup();
    fake.client.reminders.list.mockResolvedValue({
      reminders: Array.from({ length: 6 }, (_, index) =>
        reminder(`r${index.toString()}`, `Task ${index.toString()}.`),
      ),
    });
    show();

    const next = await screen.findByRole("button", { name: "Next reminders" });
    await user.click(next);
    expect(screen.getByText("Task 5.")).toBeVisible();
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveFocus();
    await user.click(next);
    expect(screen.getByText("Task 5.")).toBeVisible();
  });

  it("pages long sections and searches above ten items", async () => {
    const user = userEvent.setup();
    fake.client.reminders.list.mockResolvedValue({
      reminders: Array.from({ length: 11 }, (_, index) =>
        reminder(
          `r${index.toString()}`,
          `Task ${index.toString()}.`,
          index + 1,
        ),
      ),
    });
    show();

    const section = await screen.findByRole("region", { name: "Reminders" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(5);
    await user.click(
      within(section).getByRole("button", { name: "Next reminders" }),
    );
    expect(within(section).getByText("Task 5.")).toBeVisible();
    await user.type(screen.getByRole("searchbox"), "Task 10.");
    await waitFor(() => {
      expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    });
    expect(within(section).getByText("Task 10.")).toBeVisible();
  });

  it("offers a retry when the schedule cannot be loaded", async () => {
    fake.client.reminders.list.mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The schedule could not be loaded.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});
