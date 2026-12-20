import { render, screen } from "@testing-library/react";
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
  expect(
    screen.getByRole("link", { name: "Manager in Design" }),
  ).toHaveTextContent("Manager in Design");
  expect(
    screen.getByRole("link", { name: "Manager in Operations" }),
  ).toHaveTextContent("Manager in Operations");
});
