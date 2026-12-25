import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerKind } from "@/definitions/trigger.defn";

vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils({
    triggers: {
      get: () => Promise.resolve({ name: "alerts", kind: "webhook" }),
    },
  } as never),
}));

const { TriggerLoader } = await import("./TriggerLoader");

function show(kind: TriggerKind) {
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={new QueryClient()}>
        <TriggerLoader triggerId="1" kind={kind}>
          {(trigger) => <p>{trigger.name}</p>}
        </TriggerLoader>
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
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
