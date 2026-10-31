import { render, screen } from "@testing-library/react";
import { cn } from "cn";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { Button } from "@/components/ui/button";
import { useTestDependencies } from "@/server/testUtils";

describe("example tests", () => {
  describe("unit", () => {
    it("merges class names", () => {
      expect(cn("px-2", undefined, "py-1", "px-4")).toBe("py-1 px-4");
    });
  });

  describe("integration", () => {
    const { getContainer, nukeAppState } = useTestDependencies();

    afterEach(async () => {
      await nukeAppState();
    });

    it("runs a simple postgres query", async () => {
      const result =
        await getContainer().cradle.database.$client.query("select 1 as value");

      expect(result.rows).toEqual([{ value: 1 }]);
    });
  });

  describe("component", () => {
    it("renders a ui button", () => {
      render(<Button>Save</Button>, {
        wrapper: ComponentTestingProvider,
      });

      const button = screen.getByRole("button", { name: "Save" });

      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("data-slot", "button");
    });
  });
});
