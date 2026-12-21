import { render, screen, within } from "@testing-library/react";
import { it, expect } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { AgentName } from "./AgentName";

it("distinguishes agents with the same name in inline and stacked labels", () => {
  render(
    <>
      <a href="/agents/design">
        <AgentName name="Manager" scopeName="Design" />
      </a>
      <a href="/agents/operations">
        <AgentName name="Manager" scopeName="Operations" stacked />
      </a>
    </>,
    { wrapper: ComponentTestingProvider },
  );
  const inline = screen.getByRole("link", { name: "Manager @ Design" });
  const stacked = screen.getByRole("link", { name: "Manager @ Operations" });
  expect(inline).toHaveTextContent("Manager @ Design");
  expect(stacked).toHaveTextContent("Manager @ Operations");
  expect(within(inline).getByText("@")).not.toHaveClass("sr-only");
  expect(within(stacked).getByText("@")).toHaveClass("sr-only");
});
