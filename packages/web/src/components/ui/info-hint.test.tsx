import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { InfoHint } from "./info-hint";

describe("InfoHint", () => {
  it("opens its explanation on click", async () => {
    const user = userEvent.setup();
    render(
      <InfoHint label="Busy machines">Counts machines at work.</InfoHint>,
      {
        wrapper: ComponentTestingProvider,
      },
    );
    expect(screen.queryByText("Counts machines at work.")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "About Busy machines" }),
    );
    expect(await screen.findByText("Counts machines at work.")).toBeVisible();
  });
});
