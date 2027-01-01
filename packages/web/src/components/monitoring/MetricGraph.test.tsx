import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  MonitoringDto,
  MonitoringPointDto,
} from "@/definitions/monitoring.defn";

import { MetricGraph } from "./MetricGraph";

vi.mock("recharts", () => ({
  ComposedChart: ({ children }: { children: ReactNode }) => (
    <svg>{children}</svg>
  ),
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
}));
vi.mock("@/components/ui/chart", () => ({
  ChartContainer: ({ children }: { children: ReactNode }) => children,
  ChartTooltip: ({
    content,
  }: {
    content: (props: { active: boolean; label: number }) => ReactNode;
  }) => (
    <foreignObject>{content({ active: true, label: 10000 })}</foreignObject>
  ),
}));

const idle: MonitoringPointDto = {
  at: 0,
  end: 10000,
  elapsedSeconds: 10,
  partial: false,
  value: 0,
  amount: null,
  reportedCount: 0,
  missingCount: 0,
  unknownCoverageCount: 0,
};
const missing = { ...idle, value: null, missingCount: 1 };
const zero = { ...idle, amount: 0, reportedCount: 1 };

function renderGraph(
  groups: MonitoringPointDto[][],
  overrides: Partial<MonitoringDto> = {},
) {
  const data: MonitoringDto = {
    metric: "tokens_output",
    system: false,
    overlapping: false,
    resolutionSeconds: 10,
    stepSeconds: 10,
    effectiveFrom: 0,
    effectiveTo: 30000,
    availableFrom: 0,
    truncated: false,
    peak: null,
    bands: [],
    freshness: {
      pendingSources: 0,
      oldestPendingAt: null,
      provisional: false,
      droppedGaugeSamples: 0,
    },
    series: groups.map((points, index) => ({
      kind: "model",
      name: `Model ${index}`,
      key: String(index),
      points: points.map((point, i) => ({
        ...point,
        at: 10000 * i,
        end: 10000 * (i + 1),
      })),
    })),
    ...overrides,
  };
  render(
    <ComponentTestingProvider>
      <MetricGraph data={data} />
    </ComponentTestingProvider>,
  );
}

describe("counter readings", () => {
  it("keeps an idle baseline out of a missing total and group summary", () => {
    renderGraph([
      [idle, missing, idle],
      [idle, idle, idle],
    ]);
    expect(
      screen.getByText("No reading", { selector: "figcaption span" }),
    ).toBeVisible();
    expect(
      screen.getByText("Model 0: No reading, Model 1: 0"),
    ).toBeInTheDocument();
    expect(screen.getByText("Partial: 0 of 1 calls reported.")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("TotalNo reading");
  });
  it("does not call a range of missing values empty", () => {
    renderGraph([[missing]]);
    expect(
      screen.getByText("No reading", { selector: "figcaption span" }),
    ).toBeVisible();
    expect(
      screen.queryByText("Nothing recorded in this range."),
    ).not.toBeInTheDocument();
  });
  it("keeps reported zero in a partial total", () => {
    renderGraph([
      [idle, zero],
      [idle, missing],
    ]);
    expect(screen.getByText("0 total")).toBeVisible();
    expect(screen.getByText("Partial: 1 of 2 calls reported.")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Total0");
  });
  it("sums stored amounts with unknown coverage once across overlapping tags", () => {
    const point = { ...idle, amount: 7, value: 2520, unknownCoverageCount: 1 };
    renderGraph([[point], [point]], { overlapping: true, overall: [point] });
    expect(screen.getByText("7 total")).toBeVisible();
    expect(screen.getByText("Coverage unknown for 1 calls.")).toBeVisible();
  });
  it("shows zero for recorded idle time", () => {
    renderGraph([[idle]]);
    expect(screen.getByText("0 total")).toBeVisible();
  });
  it.each([
    "tokens_input",
    "tokens_output",
    "cost_usd",
    "model_calls",
    "model_errors",
    "model_fallbacks",
  ] as const)("shows no total for unrecorded %s", (metric) => {
    renderGraph([[{ ...idle, value: null }]], { metric });
    expect(
      screen.getByText("No reading", { selector: "figcaption span" }),
    ).toBeVisible();
    expect(screen.getByText("Nothing recorded in this range.")).toBeVisible();
  });
});
