import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerRunDto } from "@/definitions/trigger.defn";

const fake = vi.hoisted(() => ({
  client: { triggers: { runs: vi.fn() }, agents: { list: vi.fn() } },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
const { Runs } = await import("./Runs");

function run(id: string, error: string | null = null): TriggerRunDto {
  return {
    id,
    status: error === null ? "delivered" : "failed",
    event: {},
    messages: [],
    newState: null,
    error,
    log: [],
    response: null,
    startedAt: new Date("2026-12-11T12:00:00Z"),
    finishedAt: new Date("2026-12-11T12:00:02Z"),
  };
}
function show() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <Runs triggerId="trigger" />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("Trigger runs", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({ agents: [] });
  });
  it("opens the first failure, shows duration instead of IDs and loads older runs with its cursor", async () => {
    const cursor = {
      startedAt: new Date("2026-12-11T12:00:00Z"),
      id: "00000000-0000-4000-8000-000000000001",
    };
    fake.client.triggers.runs
      .mockResolvedValueOnce({
        runs: [run("newest"), run("failed", "Service unavailable")],
        nextCursor: cursor,
      })
      .mockResolvedValueOnce({
        runs: [run("older", "Old failure")],
        nextCursor: null,
      });
    show();
    const excerpt = await screen.findAllByText("Service unavailable");
    expect(excerpt[0]?.closest("details")).toHaveAttribute("open");
    expect(screen.queryByText("newest")).toBeNull();
    expect(screen.getAllByText(/2,000 ms/).length).toBeGreaterThan(0);
    await userEvent.click(
      screen.getByRole("button", { name: "Load older runs" }),
    );
    expect((await screen.findAllByText("Old failure"))[0]).toBeVisible();
    expect(fake.client.triggers.runs).toHaveBeenLastCalledWith(
      { triggerId: "trigger", limit: 20, before: cursor },
      expect.anything(),
    );
    expect(
      screen.queryByRole("button", { name: "Load older runs" }),
    ).toBeNull();
  });
  it("offers retry when runs cannot load", async () => {
    fake.client.triggers.runs
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ runs: [], nextCursor: null });
    show();
    expect(
      await screen.findByText("The runs could not be loaded."),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No runs yet")).toBeVisible();
  });
});
