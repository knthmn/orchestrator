import "@testing-library/jest-dom/vitest";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach } from "vite-plus/test";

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
