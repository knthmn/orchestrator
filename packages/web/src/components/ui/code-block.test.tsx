import { setupI18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import "@/components/testUtils";

import { CodeBlockCopyButton } from "./code-block";

describe("CodeBlockCopyButton", () => {
  it("translates Copy and Copied and copies the unmodified code", async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, "writeText");
    const i18n = setupI18n({
      locale: "de",
      messages: {
        de: { [msg`Copy`.id]: "Kopieren", [msg`Copied`.id]: "Kopiert" },
      },
    });
    render(
      <I18nProvider i18n={i18n}>
        <CodeBlockCopyButton value={"const answer = 42;\n"} />
      </I18nProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Kopieren" }));
    expect(clipboard).toHaveBeenCalledWith("const answer = 42;\n");
    expect(
      await screen.findByRole("button", { name: "Kopiert" }),
    ).toBeVisible();
  });
});
