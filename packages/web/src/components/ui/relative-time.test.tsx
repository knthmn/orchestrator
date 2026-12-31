import { act, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { TooltipProvider } from "@/components/ui/tooltip";

import { formatExactTime, RelativeTime } from "./relative-time";

const now = new Date(2026, 11, 9, 12, 0, 0);
const at = (ms: number) => new Date(now.getTime() + ms);
const day = 24 * 3_600_000;

function timestamp(date: Date) {
  return (
    <ComponentTestingProvider>
      <TooltipProvider>
        <RelativeTime date={date} />
      </TooltipProvider>
    </ComponentTestingProvider>
  );
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("RelativeTime", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [at(-20_000), "just now"],
    [at(-5 * 60_000), "5m ago"],
    [at(-3 * 3_600_000), "3h ago"],
    [at(2 * 3_600_000), "in 2h"],
    [at(-7 * day), "Dec 2"],
    [new Date(2025, 0, 3), "Jan 3, 2025"],
  ] as const)("formats %s as %s", (date, label) => {
    render(timestamp(date));
    expect(screen.getByRole("button")).toHaveTextContent(label);
  });

  it("refreshes a future date when it enters the relative window", () => {
    render(timestamp(at(7 * day)));
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Dec 16");
    advance(1);
    expect(button).toHaveTextContent("in 7d");
    act(() => {
      vi.setSystemTime(at(day));
      vi.runOnlyPendingTimers();
    });
    expect(button).toHaveTextContent("in 6d");
  });

  it("distinguishes imminent and past times without reloading", () => {
    const due = at(61_000);
    render(timestamp(due));
    const button = screen.getByRole("button");
    advance(1_000);
    expect(button).toHaveTextContent("in 1m");
    advance(1_000);
    expect(button).toHaveTextContent("in <1m");
    expect(button).toHaveAccessibleName("in less than a minute");
    expect(button).toHaveAttribute(
      "aria-description",
      formatExactTime("en", due),
    );
    advance(58_999);
    expect(button).toHaveTextContent("in <1m");
    advance(1);
    expect(button).toHaveAccessibleName("just now");
    advance(59_999);
    expect(button).toHaveTextContent("just now");
    advance(1);
    expect(button).toHaveTextContent("1m ago");
    advance(60_000);
    advance(60_000);
    expect(button).toHaveTextContent("3m ago");
  });

  it("uses the current time immediately when the timestamp changes", () => {
    const { rerender } = render(timestamp(at(-8 * day)));
    const button = screen.getByRole("button");
    advance(120_000);
    rerender(timestamp(at(140_000)));
    expect(button).toHaveTextContent("in <1m");
    advance(20_000);
    expect(button).toHaveTextContent("just now");
  });
});
