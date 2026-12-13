import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { AgentTagsEditor } from "./AgentTagsEditor";

function setup(initial: string[] = []) {
  const user = userEvent.setup();
  const submit = vi.fn();
  function Form() {
    const [value, onChange] = useState(initial);
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <AgentTagsEditor
          value={value}
          onChange={onChange}
          suggestions={[
            { tag: "infra", count: 3 },
            { tag: "testing", count: 2 },
          ]}
        />
        <button type="submit">Save</button>
      </form>
    );
  }
  render(<Form />, { wrapper: ComponentTestingProvider });
  return { user, submit, input: screen.getByRole("textbox", { name: "Tags" }) };
}

describe("AgentTagsEditor", () => {
  it("normalizes a new tag on Enter without submitting, catches duplicates and removes it", async () => {
    const { user, submit, input } = setup();
    await user.type(input, "  TEAM:Blue/ops_1-x  {Enter}");
    const remove = screen.getByRole("button", {
      name: "Remove tag team:blue/ops_1-x",
    });
    expect(input).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Added tag team:blue/ops_1-x.",
    );
    await user.type(input, " TEAM:BLUE/OPS_1-X {Enter}");
    expect(input).toHaveAccessibleDescription(/already selected/);
    await user.click(remove);
    expect(remove).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Removed tag team:blue/ops_1-x.",
    );
    expect(submit).not.toHaveBeenCalled();
  });

  it("filters suggestions, displays their usage, and excludes selected tags", async () => {
    const { user, input, submit } = setup(["testing"]);
    expect(
      screen.queryByRole("button", { name: /Add tag testing/ }),
    ).not.toBeInTheDocument();
    await user.type(input, "zzz");
    expect(
      screen.queryByRole("button", { name: /Add tag infra/ }),
    ).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, " NF ");
    const suggestion = screen.getByRole("button", { name: /Add tag infra/ });
    expect(suggestion).toHaveTextContent("3");
    await user.click(suggestion);
    expect(
      screen.getByRole("button", { name: "Remove tag infra" }),
    ).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    [" ", /Enter a tag name/],
    ["test!", /Use letters/],
    ["a".repeat(41), /at most 40/],
  ] as const)(
    "keeps rejected draft %s and describes the problem",
    async (draft, message) => {
      const { user, input } = setup();
      await user.type(input, draft);
      await user.click(screen.getByRole("button", { name: "Add tag" }));
      expect(input).toBeInvalid();
      expect(input).toHaveValue(draft);
      expect(input).toHaveAccessibleDescription(message);
    },
  );

  it("accepts a 40-character tenth tag but not an eleventh", async () => {
    const { user, input } = setup(
      Array.from({ length: 9 }, (_, i) => `tag-${i}`),
    );
    const last = "a".repeat(40);
    await user.type(input, `${last}{Enter}overflow{Enter}`);
    expect(
      screen.getByRole("button", { name: `Remove tag ${last}` }),
    ).toBeInTheDocument();
    expect(input).toHaveAccessibleDescription(/limit is 10/);
    expect(
      screen.queryByRole("button", { name: "Remove tag overflow" }),
    ).not.toBeInTheDocument();
  });
});
