import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import { AgentStatus } from "@/components/agent/AgentStatus";
import { ComponentTestingProvider } from "@/components/testUtils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { DataTable } from "./DataTable";
import { PageHeader } from "./Page";
import { RelatedRecordsSummary } from "./RelatedRecordsSummary";
import { StateIndicator } from "./StateIndicator";

function wrap(children: React.ReactNode) {
  return render(
    <ComponentTestingProvider>{children}</ComponentTestingProvider>,
  );
}

describe("shared presentations", () => {
  it("keeps work and machine facts separate across state changes", () => {
    const { rerender } = wrap(<AgentStatus work="idle" machine="off" />);
    expect(screen.getByText("Idle")).toHaveAttribute("data-state", "quiet");
    expect(screen.getByText("Machine off")).not.toHaveAttribute(
      "data-slot",
      "badge",
    );
    rerender(
      <ComponentTestingProvider>
        <AgentStatus work="working" machine="starting" needsAttention />
      </ComponentTestingProvider>,
    );
    expect(screen.getByText("Working")).toHaveAttribute("data-slot", "badge");
    expect(screen.getByText("Machine starting")).toBeVisible();
    expect(screen.getByText("Needs attention")).toBeVisible();
  });

  it("keeps identity, status and identifier in one centered header group", () => {
    wrap(
      <PageHeader
        title="Build assistant"
        status={<StateIndicator state="working">Working</StateIndicator>}
        identifier="#abc123"
      />,
    );
    const heading = screen.getByRole("heading", { name: "Build assistant" });
    expect(heading.parentElement).toHaveClass("items-center");
    expect(heading.parentElement).toContainElement(screen.getByText("Working"));
    expect(heading.parentElement).toContainElement(screen.getByText("#abc123"));
  });

  it("retains primary/state columns while progressively hiding secondary facts", () => {
    wrap(
      <DataTable
        caption="Build agents"
        rows={[{ id: "a" }]}
        getRowId={(row) => row.id}
        columns={[
          {
            id: "name",
            header: "Name",
            keepOnMobile: true,
            cell: () => "Build assistant",
          },
          {
            id: "state",
            header: "State",
            keepOnMobile: true,
            className: "w-40",
            cell: () => "Working",
          },
          {
            id: "scope",
            header: "Scope",
            visibleFrom: "lg",
            cell: () => "Engineering",
          },
          { id: "cpu", header: "CPU", visibleFrom: "xl", cell: () => "25%" },
        ]}
      />,
    );
    expect(screen.getByRole("table")).toHaveClass("table-fixed");
    expect(screen.getByRole("columnheader", { name: "Name" })).not.toHaveClass(
      "@max-[32rem]:hidden",
    );
    expect(screen.getByRole("columnheader", { name: "Scope" })).toHaveClass(
      "@max-[44rem]:hidden",
    );
    expect(screen.getByRole("cell", { name: "Engineering" })).toHaveClass(
      "@max-[44rem]:hidden",
    );
    expect(screen.getByRole("columnheader", { name: "CPU" })).toHaveClass(
      "@max-[60rem]:hidden",
    );
  });

  it("keeps external form submission working with a scrollable dialog body", async () => {
    const onSubmit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
    });
    wrap(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Grant access</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <form id="grant-test-form" onSubmit={onSubmit}>
              <label>
                Recipient
                <input name="recipient" defaultValue="Build assistant" />
              </label>
            </form>
          </DialogBody>
          <DialogFooter>
            <Button type="submit" form="grant-test-form">
              Save grants
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save grants" }));
    expect(onSubmit).toHaveBeenCalledOnce();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-h-[calc(100dvh-2rem)]");
    expect(dialog.querySelector("[data-slot=dialog-body]")).toHaveClass(
      "min-h-0",
      "overflow-y-auto",
    );
    expect(dialog.querySelector("[data-slot=dialog-footer]")).not.toHaveClass(
      "overflow-y-auto",
    );
  });
});

describe("related record summaries", () => {
  it("bounds a large relationship list and makes every full label searchable", async () => {
    const items = Array.from({ length: 43 }, (_, index) => ({
      id: String(index),
      label: `Recipient ${String(index).padStart(2, "0")}`,
      group: { id: "engineering", label: "Engineering" },
    }));
    wrap(
      <RelatedRecordsSummary
        title="Secret usage"
        items={items}
        summary="Used by 43 agents"
        maxVisible={0}
      />,
    );
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Used by 43 agents" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(20);
    await user.click(within(dialog).getByRole("button", { name: "Next page" }));
    expect(within(dialog).getByText("Recipient 20")).toBeVisible();
    await user.type(within(dialog).getByRole("searchbox"), "Recipient 42");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    expect(within(dialog).getByText("Recipient 42")).toBeVisible();
    expect(within(dialog).getByText("Engineering")).toBeVisible();
    await user.click(
      within(
        dialog.querySelector("[data-slot=dialog-footer]") as HTMLElement,
      ).getByRole("button", { name: "Close" }),
    );
    expect(trigger).toHaveFocus();
  });
});
