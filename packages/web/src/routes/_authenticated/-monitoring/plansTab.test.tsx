import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MonitoringPlansDto } from "@/definitions/monitoring.defn";

const fake = vi.hoisted(() => ({
  client: { monitoring: { plans: vi.fn() } },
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

const { PlansTab } = await import("./PlansTab");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();

function renderTab() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <PlansTab />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

const weeks = (used: number[], ranOut: number[] = []) =>
  used.map((u, i) => ({
    start: now - (used.length - i + 1) * 7 * DAY,
    reset: now - (used.length - i) * 7 * DAY,
    used: u,
    ranOutAt: ranOut.includes(i)
      ? now - (used.length - i) * 7 * DAY - DAY
      : null,
  }));

describe("Plans tab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("groups windows by plan with forecast, typical and highest, and a verdict", async () => {
    const data: MonitoringPlansDto = {
      now,
      plans: [
        {
          connectionId: "conn-max000000000",
          name: "Claude Max",
          windows: [
            {
              id: "7d",
              durationMs: 7 * DAY,
              current: {
                start: now - 5 * DAY,
                reset: now + 2 * DAY,
                used: 0.9,
                at: now - 60_000,
                earlier: { at: now - HOUR - 60_000, used: 0.8 },
                readings: [
                  { at: now - 3 * DAY, used: 0.4 },
                  { at: now - HOUR - 60_000, used: 0.8 },
                  { at: now - 60_000, used: 0.9 },
                ],
              },
              past: weeks([1, 0.6, 1, 0.8], [0, 2]),
            },
            {
              id: "5h",
              durationMs: 5 * HOUR,
              current: {
                start: now - 30 * 60_000,
                reset: now + 4.5 * HOUR,
                used: 0.2,
                at: now - 60_000,
                earlier: null,
                readings: [{ at: now - 60_000, used: 0.2 }],
              },
              past: [],
            },
          ],
        },
      ],
    };
    fake.client.monitoring.plans.mockResolvedValue(data);
    renderTab();
    const group = await screen.findByRole("rowgroup");
    expect(within(group).getByRole("rowheader")).toHaveTextContent(
      "Claude Max",
    );
    expect(group).toHaveTextContent(
      "Overused, weekly limits ran out in 2 of the last 4 weeks",
    );
    const [, weekly, short] = within(group).getAllByRole("row");
    expect(
      within(weekly as HTMLElement).getByRole("figure", {
        name: /^Weekly: 90% used, 71% of the window passed, runs out in .+, faster in the last hour$/,
      }),
    ).toBeVisible();
    expect(
      within(weekly as HTMLElement).getByRole("button", {
        name: /Faster in the last hour/,
      }),
    ).toBeVisible();
    expect(
      within(weekly as HTMLElement).getByRole("figure", {
        name: "Weekly past windows: typical 90%, highest 100%, 2 of 4 ran out",
      }),
    ).toBeVisible();
    expect(
      within(weekly as HTMLElement).getAllByRole("img", {
        name: /used, ran out/,
      }),
    ).toHaveLength(2);
    expect(
      within(short as HTMLElement).getByRole("figure", {
        name: "5-hour: 20% used, 10% of the window passed",
      }),
    ).toBeVisible();
    expect(short).not.toHaveTextContent("on pace");
    expect(short).toHaveTextContent("No past windows yet");

    const chart = within(weekly as HTMLElement).getByRole("figure", {
      name: /^Weekly: 90% used/,
    }).firstElementChild?.firstElementChild as HTMLElement;
    chart.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 40);
    fireEvent.pointerMove(chart, { clientX: 500, pointerType: "mouse" });
    expect(weekly?.textContent).toMatch(/Used .+: 40%/);
    fireEvent.pointerMove(chart, { clientX: 718, pointerType: "mouse" });
    expect(weekly?.textContent).toMatch(/Forecast .+: \d+%/);
    fireEvent.pointerLeave(chart, { pointerType: "mouse" });
    expect(weekly?.textContent).not.toMatch(/Forecast/);
  });

  it("points to model providers when no plan reported quota", async () => {
    fake.client.monitoring.plans.mockResolvedValue({ now, plans: [] });
    renderTab();
    expect(await screen.findByText("No plan quota yet")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open model providers" }),
    ).toHaveAttribute("href", "/settings/models");
  });
});
