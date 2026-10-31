// eslint-disable-next-line no-restricted-imports
import { type I18n, i18n, type Messages, setupI18n } from "@lingui/core";
import { getGlobalStartContext } from "@tanstack/react-start";
import { parse } from "cookie-es";

export const LOCALE_COOKIE_NAME = "locale";

export const locales = {
  en: "English",
} as const;

export type SupportedLocale = keyof typeof locales;

export const DEFAULT_LOCALE: SupportedLocale = "en";

export function isLocaleValid(locale: string): locale is SupportedLocale {
  return locale in locales;
}

export async function loadLocaleMessages(
  locale: SupportedLocale,
): Promise<Messages> {
  const { messages } = (await import(`../../locale/${locale}/messages.po`)) as {
    messages: Messages;
  };
  return messages;
}

export async function createI18n(locale: SupportedLocale): Promise<I18n> {
  const messages = await loadLocaleMessages(locale);
  const i18n = setupI18n();
  i18n.load(locale, messages);
  i18n.activate(locale);
  return i18n;
}

export function getLocaleFromCookieString(cookie: string | undefined) {
  const localeCookie = parse(cookie ?? "")[LOCALE_COOKIE_NAME] ?? "";
  return isLocaleValid(localeCookie) ? localeCookie : null;
}

export function getI18n() {
  return getGlobalStartContext()?.i18n ?? i18n;
}
