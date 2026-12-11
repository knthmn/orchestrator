import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";

import { DataTable, TableFooter, type DataColumn } from "./DataTable";
import { ConfirmDialog, FormDialog } from "./FormDialog";
import { type ListSort, nextListSort } from "./listSearch";
import { ListSearch } from "./ListToolbar";
import { PageHeader } from "./Page";
import { TextField } from "./TextField";
import { useStableOrder } from "./useStableOrder";

interface Agent {
  id: string;
  name: string;
  cpu: number;
}

const byCpu = (rows: readonly Agent[]) =>
  [...rows].sort((a, b) => b.cpu - a.cpu);
const getId = (row: Agent) => row.id;

function wrap(ui: React.ReactNode) {
  return render(
    <ComponentTestingProvider>
      <TooltipProvider>{ui}</TooltipProvider>
    </ComponentTestingProvider>,
  );
}

describe("useStableOrder", () => {
  it("keeps rows in place when live values change, and re-sorts on demand", () => {
    const initial = [
      { id: "a", name: "A", cpu: 50 },
      { id: "b", name: "B", cpu: 10 },
    ];
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useStableOrder({ rows, getId, sort: byCpu, orderKey: "cpu" }),
      { initialProps: { rows: initial } },
    );
    expect(result.current.rows.map(getId)).toEqual(["a", "b"]);
    expect(result.current.stale).toBe(false);

    const live = [
      { id: "a", name: "A", cpu: 5 },
      { id: "b", name: "B", cpu: 80 },
    ];
    rerender({ rows: live });
    expect(result.current.rows.map(getId)).toEqual(["a", "b"]);
    expect(result.current.rows[0]?.cpu).toBe(5);
    expect(result.current.stale).toBe(true);

    act(() => {
      result.current.resort();
    });
    expect(result.current.rows.map(getId)).toEqual(["b", "a"]);
    expect(result.current.stale).toBe(false);
  });

  it("freezes rows that load after the first render", () => {
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useStableOrder({ rows, getId, sort: byCpu, orderKey: "cpu" }),
      { initialProps: { rows: [] as Agent[] } },
    );
    rerender({
      rows: [
        { id: "a", name: "A", cpu: 50 },
        { id: "b", name: "B", cpu: 10 },
      ],
    });
    expect(result.current.rows.map(getId)).toEqual(["a", "b"]);

    rerender({
      rows: [
        { id: "a", name: "A", cpu: 5 },
        { id: "b", name: "B", cpu: 80 },
      ],
    });
    expect(result.current.rows.map(getId)).toEqual(["a", "b"]);
    expect(result.current.stale).toBe(true);
  });

  it("appends a row that leaves and comes back", () => {
    const a = { id: "a", name: "A", cpu: 50 };
    const b = { id: "b", name: "B", cpu: 10 };
    const { result, rerender } = renderHook(
      ({ rows }) =>
        useStableOrder({ rows, getId, sort: byCpu, orderKey: "cpu" }),
      { initialProps: { rows: [a, b] } },
    );
    rerender({ rows: [b] });
    rerender({ rows: [a, b] });
    expect(result.current.rows.map(getId)).toEqual(["b", "a"]);
  });

  it("takes a fresh order when the sort changes, and appends new rows", () => {
    const rows = [
      { id: "a", name: "A", cpu: 50 },
      { id: "b", name: "B", cpu: 10 },
    ];
    const { result, rerender } = renderHook(
      ({ rows, orderKey }) =>
        useStableOrder({ rows, getId, sort: byCpu, orderKey }),
      { initialProps: { rows, orderKey: "cpu" } },
    );
    rerender({
      rows: [...rows, { id: "c", name: "C", cpu: 90 }],
      orderKey: "cpu",
    });
    expect(result.current.rows.map(getId)).toEqual(["a", "b", "c"]);

    rerender({
      rows: [
        { id: "a", name: "A", cpu: 1 },
        { id: "b", name: "B", cpu: 2 },
        { id: "c", name: "C", cpu: 3 },
      ],
      orderKey: "cpu:desc",
    });
    expect(result.current.rows.map(getId)).toEqual(["c", "b", "a"]);
  });
});

describe("DataTable", () => {
  const columns: DataColumn<Agent, "name" | "cpu">[] = [
    {
      id: "name",
      header: "Agent",
      cell: (row) => row.name,
      sortKey: "name",
      keepOnMobile: true,
    },
    {
      id: "cpu",
      header: "CPU",
      cell: (row) => `${String(row.cpu)}%`,
      sortKey: "cpu",
      align: "end",
    },
  ];

  function Demo() {
    const [sort, setSort] = useState<ListSort<"name" | "cpu">>();
    return (
      <DataTable
        caption="Agents"
        columns={columns}
        rows={[{ id: "a", name: "A", cpu: 5 }]}
        getRowId={getId}
        sort={sort}
        onSort={(key) => {
          setSort(nextListSort(sort, key));
        }}
      />
    );
  }

  it("sorts by a column with the keyboard and announces the direction", async () => {
    const user = userEvent.setup();
    wrap(<Demo />);
    const cpu = screen.getByRole("columnheader", { name: "CPU" });
    expect(cpu).not.toHaveAttribute("aria-sort");

    screen.getByRole("button", { name: "CPU" }).focus();
    await user.keyboard("{Enter}");
    expect(cpu).toHaveAttribute("aria-sort", "ascending");
    await user.keyboard("{Enter}");
    expect(cpu).toHaveAttribute("aria-sort", "descending");
  });
});

describe("TableFooter", () => {
  it("shows the range and total, and moves between pages", async () => {
    const user = userEvent.setup();
    const onPage = vi.fn();
    wrap(<TableFooter page={2} pageSize={10} total={28} onPage={onPage} />);

    expect(screen.getByText("11–20 of 28")).toBeVisible();
    expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPage).toHaveBeenCalledWith(3);
    await user.click(screen.getByRole("button", { name: "Page 1" }));
    expect(onPage).toHaveBeenCalledWith(1);
  });

  it("offers Re-sort with an explanation only when the order is out of date", async () => {
    const user = userEvent.setup();
    const onResort = vi.fn();
    const { rerender } = wrap(
      <TableFooter
        page={1}
        pageSize={10}
        total={3}
        onPage={vi.fn()}
        stale={false}
        onResort={onResort}
      />,
    );
    expect(screen.queryByRole("button", { name: "Re-sort" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();

    rerender(
      <ComponentTestingProvider>
        <TooltipProvider>
          <TableFooter
            page={1}
            pageSize={10}
            total={3}
            onPage={vi.fn()}
            stale
            onResort={onResort}
          />
        </TooltipProvider>
      </ComponentTestingProvider>,
    );
    const resort = screen.getByRole("button", { name: "Re-sort" });
    await user.hover(resort);
    expect(
      await screen.findByText(
        "Row order is out of date with the latest values",
      ),
    ).toBeVisible();
    await user.click(resort);
    expect(onResort).toHaveBeenCalledOnce();
  });
});

describe("TableFooter focus", () => {
  function Paged() {
    const [page, setPage] = useState(2);
    return (
      <TableFooter page={page} pageSize={10} total={28} onPage={setPage} />
    );
  }

  it("keeps focus on Next when it reaches the last page", async () => {
    const user = userEvent.setup();
    wrap(<Paged />);
    const next = screen.getByRole("button", { name: "Next page" });
    next.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Page 3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Page 3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("moves focus to the table after Re-sort", async () => {
    const user = userEvent.setup();
    function Resortable() {
      const [stale, setStale] = useState(true);
      const tableRef = useRef<HTMLTableElement>(null);
      return (
        <div>
          <DataTable
            focusRef={tableRef}
            caption="Agents"
            columns={[
              { id: "name", header: "Agent", cell: (row: Agent) => row.name },
            ]}
            rows={[{ id: "a", name: "A", cpu: 1 }]}
            getRowId={getId}
          />
          <TableFooter
            page={1}
            pageSize={10}
            total={1}
            onPage={vi.fn()}
            stale={stale}
            tableRef={tableRef}
            onResort={() => {
              setStale(false);
            }}
          />
        </div>
      );
    }
    wrap(<Resortable />);
    screen.getByRole("button", { name: "Re-sort" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("button", { name: "Re-sort" })).toBeNull();
    expect(screen.getByRole("table", { name: "Agents" })).toHaveFocus();
  });
});

describe("TextField", () => {
  it("links the hint and the error to the input", () => {
    wrap(
      <TextField
        label="Slug"
        hint="Filled from the name."
        error="Use lowercase letters."
      />,
    );
    const input = screen.getByRole("textbox", { name: "Slug" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Filled from the name. Use lowercase letters.",
    );
  });
});

describe("FormDialog", () => {
  it("submits once with Enter and not again while pending", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { rerender } = wrap(
      <FormDialog
        title="Create scope"
        submitLabel="Create scope"
        onSubmit={onSubmit}
        onClose={vi.fn()}
      >
        <TextField label="Name" />
      </FormDialog>,
    );
    await user.type(
      await screen.findByRole("textbox", { name: "Name" }),
      "Mobile{Enter}",
    );
    expect(onSubmit).toHaveBeenCalledOnce();

    rerender(
      <ComponentTestingProvider>
        <TooltipProvider>
          <FormDialog
            title="Create scope"
            submitLabel="Create scope"
            onSubmit={onSubmit}
            onClose={vi.fn()}
            isPending
          >
            <TextField label="Name" />
          </FormDialog>
        </TooltipProvider>
      </ComponentTestingProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: "Name" }), "{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});

describe("PageHeader", () => {
  it("shows the count, identifier, primary action and the other actions in a menu", async () => {
    const user = userEvent.setup();
    const onArchive = vi.fn();
    wrap(
      <PageHeader
        title="Agent Orchestrator"
        count="7 agents"
        identifier="@agent-orchestrator"
        actions={<button type="button">Create agent</button>}
        menu={<DropdownMenuItem onClick={onArchive}>Archive</DropdownMenuItem>}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Agent Orchestrator" }),
    ).toBeVisible();
    expect(screen.getByText("7 agents")).toBeVisible();
    expect(screen.getByText("@agent-orchestrator")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(onArchive).toHaveBeenCalledOnce();
  });
});

describe("ConfirmDialog", () => {
  it("names the action on the destructive button and cancels without it", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    wrap(
      <ConfirmDialog
        title="Archive Tech Adviser?"
        description="It stops working and leaves the agents list."
        confirmLabel="Archive agent"
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Archive Tech Adviser?",
    });
    expect(dialog).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("ListSearch", () => {
  it("connects input validation to its field", () => {
    wrap(
      <>
        <ListSearch
          id="message-search"
          label="Search messages"
          value="too long"
          onChange={() => {}}
          aria-invalid
          aria-describedby="search-error"
        />
        <p id="search-error">Use 1,000 characters or fewer.</p>
      </>,
    );
    const input = screen.getByRole("searchbox", { name: "Search messages" });
    expect(input).toHaveAttribute("id", "message-search");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Use 1,000 characters or fewer.");
  });
});
