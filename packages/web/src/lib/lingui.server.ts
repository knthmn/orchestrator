import { getRequest, getResponseHeaders } from "@tanstack/react-start/server";
import { serialize } from "cookie-es";

import {
  DEFAULT_LOCALE,
  getLocaleFromCookieString,
  LOCALE_COOKIE_NAME,
} from "@/lib/lingui";

export function handleRequestLocaleCookies() {
  const request = getRequest();
  const responseHeaders = getResponseHeaders();
  const locale = getLocaleFromCookieString(
    request.headers.get("cookie") ?? undefined,
  );
  if (locale) {
    return locale;
  }

  responseHeaders.append(
    "Set-Cookie",
    serialize(LOCALE_COOKIE_NAME, DEFAULT_LOCALE, {
      maxAge: 30 * 24 * 60 * 60,
      path: "/",
      sameSite: "lax",
    }),
  );
  return DEFAULT_LOCALE;
}
