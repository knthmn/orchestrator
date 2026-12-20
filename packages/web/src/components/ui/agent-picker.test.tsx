import { setupI18n } from "@lingui/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";

import { AgentPicker, MultiAgentPicker, agentOptions } from "./agent-picker";

mockElementSize();

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
const translate = i18n._.bind(i18n);
const scopes = [
  { id: "general", name: "General" },
  { id: "ao", name: "Agent Orchestrator" },
];
const agents = [
  {
    id: "m",
    name: "Manager",
    role: "Project manager",
    scopeId: "ao",
    archivedAt: null,
  },
  {
    id: "t",
    name: "Team Lead",
    role: "",
    scopeId: "general",
    archivedAt: null,
  },
  { id: "o", name: "Old", role: "Gone", scopeId: "ao", archivedAt: new Date() },
];

describe("agentOptions", () => {
  it("groups by scope sorted by name and hides archived agents", () => {
    const options = agentOptions(translate, agents, scopes, {
      showArchived: false,
      keep: [],
    });
    expect(options.map((o) => [o.label, o.group, o.description])).toEqual([
      ["Manager", "Agent Orchestrator", "Project manager"],
      ["Team Lead", "General", undefined],
    ]);
  });

  it("shows archived agents when asked, or when selected", () => {
    expect(
      agentOptions(translate, agents, scopes, { showArchived: true, keep: [] }),
    ).toHaveLength(3);
    expect(
      agentOptions(translate, agents, scopes, {
        showArchived: false,
        keep: ["o"],
      }),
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
        name: "Manager in Agent Orchestrator, Project manager",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("searches both parts and selects the right same-name agent by ID", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <ComponentTestingProvider>
        <AgentPicker
          agents={[
            ...agents,
            {
              id: "another",
              name: "Manager",
              role: "",
              scopeId: "general",
              archivedAt: null,
            },
          ]}
          scopes={scopes}
          value="m"
          onValueChange={onValueChange}
        />
      </ComponentTestingProvider>,
    );
    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveTextContent("Manager in Agent Orchestrator");
    expect(trigger).toHaveAccessibleDescription(
      "Manager in Agent Orchestrator",
    );
    await user.click(trigger);
    const search = await screen.findByRole("combobox", {
      name: "Search agents",
    });
    await user.type(search, "manag general");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    const option = screen.getByRole("option", { name: "Manager in General" });
    expect(option.textContent).toBe("Manager");
    expect(screen.getByTitle("General")).toHaveClass("sticky");
    await user.click(option);
    expect(onValueChange).toHaveBeenCalledWith("another");
  });

  it.each(["field", "filter"] as const)(
    "qualifies selected agents including archives in a %s",
    (variant) => {
      render(
        <ComponentTestingProvider>
          <MultiAgentPicker
            agents={agents}
            scopes={scopes}
            value={["t", "o"]}
            variant={variant}
            onValueChange={vi.fn()}
          />
        </ComponentTestingProvider>,
      );
      const trigger = screen.getByRole("combobox");
      const full = "Team Lead in General, Old in Agent Orchestrator";
      expect(trigger).toHaveTextContent(full);
      expect(trigger).toHaveAttribute("title", full);
      if (variant === "filter")
        expect(trigger).toHaveAccessibleName(`Agent: ${full}`);
      else expect(trigger).toHaveAccessibleDescription(full);
    },
  );

  it("never falls back to an ID or local name when the scope is missing", () => {
    render(
      <ComponentTestingProvider>
        <AgentPicker
          agents={agents}
          scopes={[]}
          value="m"
          onValueChange={vi.fn()}
        />
      </ComponentTestingProvider>,
    );
    expect(screen.getByRole("combobox").textContent).toBe("Agent unavailable");
  });
});
