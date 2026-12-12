import { renderHook, render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { AGENT_KINDS, AgentKind } from "@/definitions/agent.defn";

import { AgentAvatar } from "./AgentAvatar";
import { useAgentKindLabels } from "./agentKindLabels";

describe("AgentAvatar", () => {
  it("shows the scope's tint and falls back to General on gray", () => {
    const { container, rerender } = render(
      <AgentAvatar kind="build" color="teal" />,
    );
    const avatar = container.querySelector("[data-slot=agent-avatar]");
    expect(avatar).toHaveClass("bg-tint-teal-soft", "text-tint-teal");
    expect(avatar?.querySelector("svg")).toHaveClass("lucide-hammer");

    rerender(<AgentAvatar kind={undefined} color={undefined} />);
    const fallback = container.querySelector("[data-slot=agent-avatar]");
    expect(fallback).toHaveClass("bg-tint-gray-soft");
    expect(fallback?.querySelector("svg")).toHaveClass("lucide-bot");
  });

  it("labels every kind with the meaning agents see", () => {
    const { result } = renderHook(() => useAgentKindLabels(), {
      wrapper: ComponentTestingProvider,
    });
    for (const kind of AgentKind.options) {
      expect(result.current[kind].meaning).toBe(AGENT_KINDS[kind]);
    }
  });
});
