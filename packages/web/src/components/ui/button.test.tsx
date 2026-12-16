import { render, screen } from "@testing-library/react";
import { PinIcon } from "lucide-react";
import { describe, expect, it } from "vite-plus/test";

import { Button } from "./button";

describe("Button", () => {
  it("replaces the icon of an icon button with the spinner while pending", () => {
    render(
      <Button size="icon-sm" aria-label="Pin" isPending>
        <PinIcon data-testid="pin" aria-hidden />
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Pin" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByTestId("pin")).toBeNull();
    expect(button.querySelectorAll("svg")).toHaveLength(1);
  });

  it("keeps the label of a text button next to the spinner while pending", () => {
    render(<Button isPending>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.textContent).toBe("Save");
    expect(button.querySelectorAll("svg")).toHaveLength(1);
  });
});
