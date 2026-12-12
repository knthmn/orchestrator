import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { TooltipProvider } from "@/components/ui/tooltip";

import {
  formatRelativeTime,
  refreshDelay,
  RelativeTime,
} from "./relative-time";

const now = new Date(2026, 11, 9, 12, 0, 0);
const at = (ms: number) => new Date(now.getTime() + ms);

describe("formatRelativeTime", () => {
  it("formats past and future times", () => {
    expect(formatRelativeTime("en", at(-20_000), now, "just now")).toBe(
      "just now",
    );
    expect(formatRelativeTime("en", at(-5 * 60_000), now, "just now")).toBe(
      "5m ago",
    );
    expect(formatRelativeTime("en", at(-3 * 3_600_000), now, "just now")).toBe(
      "3h ago",
    );
    expect(formatRelativeTime("en", at(2 * 3_600_000), now, "just now")).toBe(
      "in 2h",
    );
  });

  it("shows the date after seven days", () => {
    expect(
      formatRelativeTime("en", new Date(2026, 11, 1), now, "just now"),
    ).toBe("Dec 1");
    expect(
      formatRelativeTime("en", new Date(2025, 0, 3), now, "just now"),
    ).toBe("Jan 3, 2025");
  });
});

describe("refreshDelay", () => {
  it("updates often under a minute, every minute after, and not for dates", () => {
    expect(refreshDelay(at(-10_000), now)).toBe(10_000);
    expect(refreshDelay(at(-3_600_000), now)).toBe(60_000);
    expect(refreshDelay(new Date(2026, 0, 1), now)).toBeNull();
  });
});

describe("RelativeTime", () => {
  it("refreshes a future date when it enters the relative window", () => {
    vi.useFakeTimers({ now });
    render(
      <ComponentTestingProvider>
        <TooltipProvider>
          <RelativeTime date={at(7 * 24 * 3_600_000)} />
        </TooltipProvider>
      </ComponentTestingProvider>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("Dec 16");
    act(() => {
      vi.setSystemTime(at(24 * 3_600_000));
      vi.runOnlyPendingTimers();
    });
    expect(screen.getByRole("button")).toHaveTextContent("in 6d");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps updating while shown", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 9, 12, 0, 0) });
    render(
      <ComponentTestingProvider>
        <TooltipProvider>
          <RelativeTime date={new Date(2026, 11, 9, 11, 59, 30)} />
        </TooltipProvider>
      </ComponentTestingProvider>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("just now");
    const advance = (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 10_000) {
        act(() => {
          vi.advanceTimersByTime(10_000);
        });
      }
    };
    advance(40_000);
    expect(screen.getByRole("button")).toHaveTextContent("1m ago");
    advance(120_000);
    expect(screen.getByRole("button")).toHaveTextContent("3m ago");
  });
});
