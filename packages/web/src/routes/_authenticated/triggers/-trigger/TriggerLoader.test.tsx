import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerKind } from "@/definitions/trigger.defn";

const get = vi.hoisted(() => vi.fn());

vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils({
    triggers: { get },
  } as never),
}));

const { TriggerLoader } = await import("./TriggerLoader");

beforeEach(() => {
  get.mockReset().mockResolvedValue({ name: "alerts", kind: "webhook" });
});

const missing = () =>
  new ORPCError("TRIGGER_NOT_FOUND", { defined: true, status: 404 });

function show(kind: TriggerKind, live = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <TriggerLoader triggerId="1" kind={kind} live={live}>
          {(trigger) => (
            <>
              <p>{trigger.name}</p>
              <input aria-label="Draft" />
            </>
          )}
        </TriggerLoader>
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  const refetch = () =>
    act(async () => {
      await queryClient.invalidateQueries();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  return { ...view, queryClient, refetch };
}

it("shows a webhook at its own address", async () => {
  show("webhook");
  expect(await screen.findByText("alerts")).toBeVisible();
});

it("does not find a webhook at a trigger address", async () => {
  show("schedule");
  expect(await screen.findByText("Page not found")).toBeVisible();
  expect(screen.queryByText("alerts")).toBeNull();
});

it("does not find a webhook that does not exist", async () => {
  get.mockRejectedValue(missing());
  show("webhook");
  expect(await screen.findByText("Page not found")).toBeVisible();
  expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull();
});

it("keeps a deleted webhook gone when a later refresh fails", async () => {
  const { queryClient, refetch, unmount } = show("webhook", true);
  expect(await screen.findByText("alerts")).toBeVisible();
  get.mockRejectedValue(missing());
  await refetch();
  expect(screen.getByText("Page not found")).toBeVisible();

  get.mockRejectedValue(new Error("offline"));
  await refetch();
  expect(get).toHaveBeenCalledTimes(3);
  expect(screen.getByText("Page not found")).toBeVisible();
  expect(screen.queryByText("alerts")).toBeNull();

  unmount();
  expect(queryClient.getQueryCache().getAll()).toEqual([]);
});

it("keeps an unsaved draft when its webhook was deleted", async () => {
  const { refetch } = show("webhook");
  await userEvent.type(await screen.findByLabelText("Draft"), "unsaved");
  get.mockRejectedValue(missing());
  await refetch();
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText("Draft")).toHaveValue("unsaved");
  expect(screen.queryByText("Page not found")).toBeNull();
});

it("offers a retry when loading fails for another reason", async () => {
  get.mockRejectedValueOnce(new Error("offline"));
  show("webhook");
  await userEvent.click(
    await screen.findByRole("button", { name: /retry|try again/i }),
  );
  expect(await screen.findByText("alerts")).toBeVisible();
});
