import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockMatchMedia,
} from "@/components/testUtils";

import {
  DateRangePicker,
  formatDateRange,
  isDateRangePresetId,
  resolvePreset,
} from "./date-range-picker";

mockMatchMedia(false);

const presets = [
  { id: "last-hour", label: "Last hour" },
  { id: "last-24-hours", label: "Last 24 hours" },
];

describe("resolvePreset", () => {
  it("resolves presets relative to now", () => {
    const now = new Date(2026, 11, 9, 15, 30);
    expect(resolvePreset("last-hour", now)).toEqual({
      from: new Date(2026, 11, 9, 14, 30),
      to: now,
    });
    expect(resolvePreset("today", now).from).toEqual(new Date(2026, 11, 9));
    expect(isDateRangePresetId("last-7-days")).toBe(true);
    expect(isDateRangePresetId("never")).toBe(false);
  });
});

describe("formatDateRange", () => {
  it("adds times when the range is not whole days", () => {
    const year = new Date().getFullYear();
    expect(
      formatDateRange(
        "en",
        new Date(year, 11, 9, 14, 0),
        new Date(year, 11, 9, 16, 0),
        new Date(year, 11, 10),
      ),
    ).toMatch(/^Dec 9, 2:00\s?–\s?4:00\sPM$/);
  });

  it("formats a range in the same year", () => {
    const year = new Date().getFullYear();
    expect(
      formatDateRange(
        "en",
        new Date(year, 11, 2),
        new Date(year, 11, 8, 23, 59),
        new Date(year, 11, 9),
      ),
    ).toMatch(/^Dec 2\s–\s8$/);
  });
});

describe("DateRangePicker", () => {
  it("chooses a preset or an extra option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <ComponentTestingProvider>
        <DateRangePicker
          label="Last run"
          presets={presets}
          extras={[{ id: "never", label: "Never ran" }]}
          value={null}
          onValueChange={onValueChange}
        />
      </ComponentTestingProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Last run" }));
    await user.click(
      await screen.findByRole("button", { name: "Last 24 hours" }),
    );
    expect(onValueChange).toHaveBeenLastCalledWith({
      kind: "preset",
      id: "last-24-hours",
    });
    await user.click(screen.getByRole("button", { name: "Last run" }));
    await user.click(await screen.findByRole("button", { name: "Never ran" }));
    expect(onValueChange).toHaveBeenLastCalledWith({
      kind: "preset",
      id: "never",
    });
  });

  function renderRange(from: Date, to: Date, onValueChange: () => void) {
    render(
      <ComponentTestingProvider>
        <DateRangePicker
          label="Last run"
          presets={presets}
          value={{ kind: "range", from, to }}
          onValueChange={onValueChange}
        />
      </ComponentTestingProvider>,
    );
  }

  it("applies a custom range with times", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const year = new Date().getFullYear();
    renderRange(
      new Date(year, 11, 2, 0, 0),
      new Date(year, 11, 8, 23, 59),
      onValueChange,
    );
    await user.click(screen.getByRole("button", { name: /^Last run:/ }));
    const end = await screen.findByLabelText("End time");
    await user.clear(end);
    await user.type(end, "12:30");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onValueChange).toHaveBeenLastCalledWith({
      kind: "range",
      from: new Date(year, 11, 2, 0, 0),
      to: new Date(year, 11, 8, 12, 30),
    });
  });

  it("refuses an end before the start", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const year = new Date().getFullYear();
    renderRange(
      new Date(year, 11, 2, 15, 0),
      new Date(year, 11, 2, 16, 0),
      onValueChange,
    );
    await user.click(screen.getByRole("button", { name: /^Last run:/ }));
    const end = await screen.findByLabelText("End time");
    await user.clear(end);
    await user.type(end, "09:00");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The end time is before the start time.",
    );
    expect(end).toHaveAttribute("aria-invalid", "true");
    expect(end).toHaveAccessibleDescription(
      "The end time is before the start time.",
    );
    await user.type(end, "1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an unknown preset id and lets it be cleared", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <ComponentTestingProvider>
        <DateRangePicker
          label="Last run"
          presets={presets}
          value={{ kind: "preset", id: "last-month" }}
          onValueChange={onValueChange}
        />
      </ComponentTestingProvider>,
    );
    expect(
      screen.getByRole("button", { name: "Last run: last-month" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear Last run" }));
    expect(onValueChange).toHaveBeenLastCalledWith(null);
  });

  it("shows the chosen preset on the trigger", () => {
    render(
      <ComponentTestingProvider>
        <DateRangePicker
          label="Last run"
          presets={presets}
          value={{ kind: "preset", id: "last-hour" }}
          onValueChange={() => {}}
        />
      </ComponentTestingProvider>,
    );
    expect(
      screen.getByRole("button", { name: "Last run: Last hour" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Clear Last run" }),
    ).toBeInTheDocument();
  });

  it("has no clear button when required", () => {
    render(
      <ComponentTestingProvider>
        <DateRangePicker
          required
          label="Range"
          presets={presets}
          value={{ kind: "preset", id: "last-hour" }}
          onValueChange={() => {}}
        />
      </ComponentTestingProvider>,
    );
    expect(
      screen.getByRole("button", { name: "Range: Last hour" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear Range" }),
    ).not.toBeInTheDocument();
  });
});
