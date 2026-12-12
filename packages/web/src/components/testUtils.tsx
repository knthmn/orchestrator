import "@testing-library/jest-dom/vitest";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll } from "vite-plus/test";

const i18n = setupI18n({
  locale: "en",
  messages: { en: {} },
});

export const ComponentTestingProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  return <I18nProvider i18n={i18n}>{children}</I18nProvider>;
};

afterEach(() => {
  cleanup();
});

export async function chooseOption(
  user: UserEvent,
  trigger: HTMLElement,
  option: string,
) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

export function mockElementSize() {
  const keys = [
    "clientHeight",
    "clientWidth",
    "offsetHeight",
    "offsetWidth",
  ] as const;
  const originals = keys.map((key) =>
    Object.getOwnPropertyDescriptor(HTMLElement.prototype, key),
  );
  beforeAll(() => {
    for (const key of keys) {
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get: () => (key.endsWith("Height") ? 320 : 288),
      });
    }
  });
  afterAll(() => {
    keys.forEach((key, index) => {
      const original = originals[index];
      if (original !== undefined) {
        Object.defineProperty(HTMLElement.prototype, key, original);
      }
    });
  });
}

export function mockMatchMedia(matches: boolean) {
  const original = window.matchMedia;
  beforeAll(() => {
    window.matchMedia = (query: string) =>
      Object.assign(new EventTarget(), {
        matches,
        media: query,
        onchange: null,
      }) as unknown as MediaQueryList;
  });
  afterAll(() => {
    window.matchMedia = original;
  });
}
