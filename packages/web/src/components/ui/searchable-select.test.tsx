import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";

import {
  MultiSelect,
  SearchableSelect,
  matchOptions,
  type SelectOption,
} from "./searchable-select";

const states: SelectOption[] = [
  { value: "attention", label: "Needs attention", count: 2 },
  { value: "working", label: "Working", count: 5 },
  { value: "failed", label: "Failed", count: 1 },
  { value: "idle", label: "Idle", count: 20 },
];

mockElementSize();

function renderWithI18n(node: React.ReactNode) {
  return render(<ComponentTestingProvider>{node}</ComponentTestingProvider>);
}

function MultiHarness({ onChange }: { onChange: (value: string[]) => void }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <MultiSelect
      label="State"
      options={states}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe("matchOptions", () => {
  it("matches every term against label, description and group", () => {
    const options: SelectOption[] = [
      {
        value: "a",
        label: "Manager",
        description: "Project manager",
        group: "Agent Orchestrator",
      },
      { value: "b", label: "Maintainer", group: "AI Assistant" },
    ];
    expect(matchOptions(options, "orchestr proj").map((o) => o.value)).toEqual([
      "a",
    ]);
    expect(matchOptions(options, "assistant").map((o) => o.value)).toEqual([
      "b",
    ]);
    expect(matchOptions(options, "  ")).toHaveLength(2);
  });

  it("ignores case and accents", () => {
    expect(
      matchOptions([{ value: "z", label: "Zürich" }], "zurich"),
    ).toHaveLength(1);
  });

  it("filters 1,000 options quickly", () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({
      value: String(index),
      label: `Agent ${String(index)}`,
      description: `Role ${String(index)}`,
    }));
    const start = performance.now();
    for (let i = 0; i < 20; i++) matchOptions(many, `agent ${String(i)}`);
    expect((performance.now() - start) / 20).toBeLessThan(16);
  });
});

describe("SearchableSelect", () => {
  it("searches and picks an option with the keyboard", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <SearchableSelect
        label="Status"
        options={states}
        value={null}
        onValueChange={onValueChange}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    await user.type(
      await screen.findByRole("combobox", { name: "Search" }),
      "fail",
    );
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith("failed");
  });

  it("starts a search when typing on the closed trigger", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <SearchableSelect
        label="Status"
        options={states}
        value={null}
        onValueChange={() => {}}
      />,
    );
    screen.getByRole("combobox").focus();
    await user.keyboard("w");
    expect(await screen.findByRole("combobox", { name: "Search" })).toHaveValue(
      "w",
    );
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("says when nothing matches", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <SearchableSelect
        label="Status"
        options={states}
        value={null}
        onValueChange={() => {}}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    await user.type(
      await screen.findByRole("combobox", { name: "Search" }),
      "zzz",
    );
    expect(await screen.findByText(/^No matches/)).toBeInTheDocument();
  });

  it("renders only the visible rows of a long list", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 1000 }, (_, index) => ({
      value: String(index),
      label: `Option ${String(index)}`,
    }));
    renderWithI18n(
      <SearchableSelect
        label="Many"
        options={many}
        value={null}
        onValueChange={() => {}}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    const options = await screen.findAllByRole("option");
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThan(60);
  });
});

describe("SearchableSelect with mixed rows", () => {
  it("resizes rows when a search keeps the row count", async () => {
    const user = userEvent.setup();
    const options: SelectOption[] = [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta", description: "Second" },
    ];
    renderWithI18n(
      <SearchableSelect
        label="Pick"
        options={options}
        value={null}
        onValueChange={() => {}}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    const search = await screen.findByRole("combobox", { name: "Search" });
    await user.type(search, "alpha");
    expect(
      await screen.findByRole("option", { name: "Alpha" }),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "beta" } });
    const option = await screen.findByRole("option", { name: "Beta, Second" });
    expect(option.parentElement).toHaveStyle({ height: "44px" });
  });

  it("shows a value that is not in the options and can clear it", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <SearchableSelect
        variant="filter"
        label="Scope"
        options={states}
        value="deleted-id"
        onValueChange={onValueChange}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Scope: deleted-id" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear Scope" }));
    expect(onValueChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("combobox", { name: /Scope/ })).toHaveFocus();
  });
});

describe("MultiSelect", () => {
  it("toggles values, stays open, and shows them on the trigger", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<MultiHarness onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "State" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Working, 5" }));
    await user.click(screen.getByRole("option", { name: "Failed, 1" }));
    expect(onChange).toHaveBeenLastCalledWith(["working", "failed"]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "State: Working, Failed" }),
    ).toHaveTextContent("State:Working, Failed");
  });

  it("keeps values that are not in the options when toggling", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <MultiSelect
        label="State"
        options={states}
        value={["gone"]}
        onValueChange={onValueChange}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "State: gone" }));
    await user.click(await screen.findByRole("option", { name: /Working/ }));
    expect(onValueChange).toHaveBeenLastCalledWith(["gone", "working"]);
  });

  it("selects all matching options and clears", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<MultiHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "State" }));
    await user.click(await screen.findByRole("button", { name: "Select all" }));
    expect(onChange).toHaveBeenLastCalledWith([
      "attention",
      "working",
      "failed",
      "idle",
    ]);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("clears from the trigger", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <MultiSelect
        label="State"
        options={states}
        value={["working", "failed", "idle"]}
        onValueChange={onValueChange}
      />,
    );
    expect(screen.getByRole("combobox", { name: /State/ })).toHaveTextContent(
      "Working +2",
    );
    await user.click(screen.getByRole("button", { name: "Clear State" }));
    expect(onValueChange).toHaveBeenLastCalledWith([]);
  });
});

describe("selector contracts", () => {
  it("names field selectors without an external label", () => {
    renderWithI18n(
      <>
        <SearchableSelect
          label="Status"
          options={states}
          value="working"
          onValueChange={vi.fn()}
        />
        <MultiSelect
          variant="field"
          label="States"
          options={states}
          value={["working"]}
          onValueChange={vi.fn()}
        />
      </>,
    );
    expect(screen.getByRole("combobox", { name: "Status" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "States" })).toBeVisible();
  });
  it("does not clear populated disabled selectors", async () => {
    const user = userEvent.setup();
    const single = vi.fn();
    const multiple = vi.fn();
    renderWithI18n(
      <>
        <SearchableSelect
          variant="filter"
          label="Status"
          disabled
          options={states}
          value="working"
          onValueChange={single}
        />
        <MultiSelect
          label="States"
          disabled
          options={states}
          value={["working"]}
          onValueChange={multiple}
        />
      </>,
    );
    expect(screen.getByRole("button", { name: "Clear Status" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear States" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Clear Status" }));
    await user.click(screen.getByRole("button", { name: "Clear States" }));
    expect(single).not.toHaveBeenCalled();
    expect(multiple).not.toHaveBeenCalled();
  });
});
