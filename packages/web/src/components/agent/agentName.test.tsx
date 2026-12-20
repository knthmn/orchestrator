import { render, screen } from "@testing-library/react";
import { it, expect } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { AgentName } from "./AgentName";

it("distinguishes agents with the same name in inline and stacked labels", () => {
  render(
    <>
      <AgentName name="Manager" scopeName="Design" />
      <AgentName name="Manager" scopeName="Operations" stacked />
    </>,
    { wrapper: ComponentTestingProvider },
  );
  expect(screen.getByTitle("Manager in Design")).toHaveTextContent(
    "Manager in Design",
  );
  expect(screen.getByTitle("Manager in Operations")).toHaveTextContent(
    "Manager in Operations",
  );
});
