import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";

import { AgentPicker, agentOptions } from "./agent-picker";

mockElementSize();

const scopes = [
  { id: "org", parentId: null, name: "Organization" },
  { id: "ao", parentId: "org", name: "Agent Orchestrator" },
];
const agents = [
  {
    id: "m",
    name: "Manager",
    role: "Project manager",
    scopeId: "ao",
    archivedAt: null,
  },
  { id: "t", name: "Team Lead", role: "", scopeId: "org", archivedAt: null },
  { id: "o", name: "Old", role: "Gone", scopeId: "ao", archivedAt: new Date() },
];

describe("agentOptions", () => {
  it("groups by scope in tree order and hides archived agents", () => {
    const options = agentOptions(agents, scopes, {
      showArchived: false,
      keep: [],
    });
    expect(options.map((o) => [o.label, o.group, o.description])).toEqual([
      ["Team Lead", "Organization", undefined],
      ["Manager", "Agent Orchestrator", "Project manager"],
    ]);
  });

  it("shows archived agents when asked, or when selected", () => {
    expect(
      agentOptions(agents, scopes, { showArchived: true, keep: [] }),
    ).toHaveLength(3);
    expect(
      agentOptions(agents, scopes, { showArchived: false, keep: ["o"] }),
    ).toHaveLength(3);
  });
});

function Harness({ withSwitch }: { withSwitch: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <AgentPicker
      agents={agents}
      scopes={scopes}
      value={null}
      onValueChange={() => {}}
      showArchived={show}
      onShowArchivedChange={withSwitch ? setShow : undefined}
    />
  );
}

describe("AgentPicker", () => {
  it("shows archived agents after turning on the switch", async () => {
    const user = userEvent.setup();
    render(
      <ComponentTestingProvider>
        <Harness withSwitch />
      </ComponentTestingProvider>,
    );
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("switch", { name: "Show archived" }));
    expect(await screen.findAllByRole("option")).toHaveLength(3);
  });

  it("names the scope of each agent for screen readers", async () => {
    const user = userEvent.setup();
    render(
      <ComponentTestingProvider>
        <Harness withSwitch={false} />
      </ComponentTestingProvider>,
    );
    await user.click(screen.getByRole("combobox"));
    expect(
      await screen.findByRole("option", {
        name: "Manager, Project manager, Agent Orchestrator",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});
