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

function MultiHarness({
  onChange,
  selectAll,
  search,
}: {
  onChange: (value: string[]) => void;
  selectAll?: boolean;
  search?: boolean;
}) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <MultiSelect
      selectAll={selectAll}
      search={search}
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
  it("matches scope names but not the generated separator", () => {
    const general = {
      value: "a",
      label: "Manager",
      group: "General",
      selectedLabel: "Manager @ General",
    };
    const infra = {
      value: "b",
      label: "Manager",
      group: "Infra",
      selectedLabel: "Manager @ Infra",
    };
    expect(matchOptions([general, infra], "in")).toEqual([infra]);
    expect(matchOptions([general, infra], "@")).toEqual([]);
  });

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
  it("keeps the current scope mounted beyond overscan and replaces it on scroll", async () => {
    const user = userEvent.setup();
    const options = Array.from({ length: 100 }, (_, i) => ({
      value: String(i),
      label: `Agent ${i}`,
      group: i < 50 ? "Design" : "Operations",
    }));
    renderWithI18n(
      <SearchableSelect
        options={options}
        value={null}
        label="Agent"
        onValueChange={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    const scroller = (await screen.findByTitle("Design")).closest(
      ".overflow-auto",
    );
    if (!scroller) throw new Error("Missing option scroller");
    fireEvent.scroll(scroller, { target: { scrollTop: 800 } });
    expect(await screen.findByText("Agent 25")).toBeVisible();
    expect(screen.queryByText("Agent 0")).toBeNull();
    expect(screen.getByTitle("Design")).toBeVisible();
    fireEvent.scroll(scroller, { target: { scrollTop: 2400 } });
    expect(await screen.findByText("Agent 75")).toBeVisible();
    expect(screen.queryByTitle("Design")).toBeNull();
    expect(screen.getByTitle("Operations")).toBeVisible();
  });

  it("shows the full label on an ungrouped option and its filter", async () => {
    const user = userEvent.setup();
    const option = {
      value: "a",
      label: "Manager",
      selectedLabel: "Manager @ Design",
    };
    renderWithI18n(
      <SearchableSelect
        label="Agent"
        variant="filter"
        options={[option]}
        value="a"
        onValueChange={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("combobox", {
      name: "Agent: Manager @ Design",
    });
    expect(trigger).toHaveTextContent(option.selectedLabel);
    await user.click(trigger);
    await user.type(
      await screen.findByRole("combobox", { name: "Search" }),
      "design",
    );
    expect(
      screen.getByRole("option", { name: option.selectedLabel }),
    ).toHaveTextContent(option.selectedLabel);
  });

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

  it("offers Select all only when asked", async () => {
    const user = userEvent.setup();
    renderWithI18n(<MultiHarness onChange={vi.fn()} />);
    await user.click(screen.getByRole("combobox", { name: "State" }));
    expect(await screen.findByRole("button", { name: "Clear" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Select all" }),
    ).not.toBeInTheDocument();
  });

  it("selects all matching options and clears", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<MultiHarness onChange={onChange} selectAll />);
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

const sorts: SelectOption<"name" | "updated">[] = [
  { value: "name", label: "Name" },
  { value: "updated", label: "Recently updated" },
];

describe("fixed lists without search", () => {
  it("opens a listbox without a search box and picks with type-ahead", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <SearchableSelect
        variant="filter"
        search={false}
        required
        label="Sort"
        options={sorts}
        value="name"
        onValueChange={onValueChange}
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Sort: Name" });
    expect(
      screen.queryByRole("button", { name: "Clear Sort" }),
    ).not.toBeInTheDocument();
    await user.click(trigger);
    expect(await screen.findByRole("listbox", { name: "Sort" })).toBeVisible();
    expect(
      screen.queryByRole("combobox", { name: "Search" }),
    ).not.toBeInTheDocument();
    await user.keyboard("r");
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith("updated");
  });

  it("toggles several values and keeps unknown ones", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <MultiSelect
        search={false}
        label="State"
        options={states}
        value={["gone", "working"]}
        onValueChange={onValueChange}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: /State/ }));
    await user.click(await screen.findByRole("option", { name: "Failed, 1" }));
    expect(onValueChange).toHaveBeenLastCalledWith([
      "gone",
      "working",
      "failed",
    ]);
    expect(screen.getByRole("listbox")).toBeVisible();
  });
});

describe("required selects", () => {
  it("has no clear button and does not deselect the chosen option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <SearchableSelect
        variant="filter"
        required
        label="Status"
        options={states}
        value="working"
        onValueChange={onValueChange}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Clear Status" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Status: Working" }));
    await user.click(await screen.findByRole("option", { name: "Working, 5" }));
    expect(onValueChange).not.toHaveBeenCalledWith(null);
  });
});
