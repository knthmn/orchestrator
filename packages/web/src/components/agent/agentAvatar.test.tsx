import { renderHook, render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { AGENT_ICONS, AgentIcon } from "@/definitions/agent.defn";

import { AgentAvatar } from "./AgentAvatar";
import { useAgentIconLabels } from "./agentIconLabels";

describe("AgentAvatar", () => {
  it("shows the scope's tint and falls back to General on gray", () => {
    const { container, rerender } = render(
      <AgentAvatar icon="build" color="teal" />,
    );
    const avatar = container.querySelector("[data-slot=agent-avatar]");
    expect(avatar).toHaveClass("bg-tint-teal-soft", "text-tint-teal");
    expect(avatar?.querySelector("svg")).toHaveClass("lucide-hammer");

    rerender(<AgentAvatar icon={undefined} color={undefined} />);
    const fallback = container.querySelector("[data-slot=agent-avatar]");
    expect(fallback).toHaveClass("bg-tint-gray-soft");
    expect(fallback?.querySelector("svg")).toHaveClass("lucide-bot");
  });

  it("labels every icon with the meaning agents see", () => {
    const { result } = renderHook(() => useAgentIconLabels(), {
      wrapper: ComponentTestingProvider,
    });
    for (const icon of AgentIcon.options) {
      expect(result.current[icon].meaning).toBe(AGENT_ICONS[icon]);
    }
  });
});
