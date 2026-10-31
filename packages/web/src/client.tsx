// eslint-disable-next-line no-restricted-imports
import { i18n } from "@lingui/core";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";

import {
  DEFAULT_LOCALE,
  getLocaleFromCookieString,
  loadLocaleMessages,
} from "@/lib/lingui";

const locale = getLocaleFromCookieString(document.cookie) || DEFAULT_LOCALE;
const messages = await loadLocaleMessages(locale);
i18n.load(locale, messages);
i18n.activate(locale);

hydrateRoot(
  document,
  <StrictMode>
    <StartClient />
  </StrictMode>,
);
