import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import { chooseOption } from "@/components/testUtils";

import { FilterSelect, OptionSelect } from "./option-select";

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];

describe("OptionSelect", () => {
  it("shows nothing for a value without an option", () => {
    render(
      <OptionSelect
        id="pick"
        value="gone"
        options={options}
        onValueChange={() => {}}
      />,
    );

    expect(screen.getByRole("combobox")).not.toHaveTextContent("gone");
  });
});

describe("FilterSelect", () => {
  it("chooses an option and clears it with the all option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const { rerender } = render(
      <FilterSelect
        value={undefined}
        allLabel="All letters"
        options={options}
        onValueChange={onValueChange}
      />,
    );

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveTextContent("All letters");
    await chooseOption(user, trigger, "Beta");
    expect(onValueChange).toHaveBeenLastCalledWith("b");

    rerender(
      <FilterSelect
        value="b"
        allLabel="All letters"
        options={options}
        onValueChange={onValueChange}
      />,
    );
    expect(trigger).toHaveTextContent("Beta");
    await chooseOption(user, trigger, "All letters");
    expect(onValueChange).toHaveBeenLastCalledWith(undefined);
  });
});
