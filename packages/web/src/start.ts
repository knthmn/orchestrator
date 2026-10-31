import {
  createMiddleware,
  createStart,
  getGlobalStartContext,
} from "@tanstack/react-start";
import { asFunction, asValue, createContainer, InjectionMode } from "awilix";
import { pino } from "pino";
import pinoPretty from "pino-pretty";

import { getServerEnv } from "@/env";
import { createI18n } from "@/lib/lingui";
import { handleRequestLocaleCookies } from "@/lib/lingui.server";
import { getAuth } from "@/server/auth";
import type { Cradle } from "@/server/cradle";
import { getDatabase } from "@/server/database/database";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import { serviceRegistrations } from "@/server/services/registrations";

function getContainerFromEnv() {
  const container = createContainer<Cradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  });

  const env = getServerEnv();
  const logger = pino(
    { level: env.LOG_LEVEL ?? "info" },
    process.env["NODE_ENV"] === "development" ? pinoPretty() : undefined,
  );

  container.register({
    ...serviceRegistrations,
    logger: asValue(logger),
    database: asValue(getDatabase({ logger }, env.DATABASE_URL)),
    email: asFunction(
      () =>
        new EmailAdapter({
          connectionUrl: env.EMAIL_CONNECTION_URL,
        }),
    ).singleton(),
    auth: asFunction((deps: Cradle) =>
      getAuth(deps, {
        authSecret: env.AUTH_SECRET,
        origin: env.ORIGIN,
        rateLimit: env.AUTH_RATE_LIMIT,
        systemEmailFrom: env.SYSTEM_EMAIL_FROM,
        trustedProxies: env.TRUSTED_PROXIES,
      }),
    ).singleton(),
  });

  return container;
}

const container = getContainerFromEnv();

const containerInjectionMiddleware = createMiddleware().server(({ next }) =>
  next({
    context: { container },
  }),
);

const localeMiddleware = createMiddleware().server(async ({ next }) => {
  const locale = handleRequestLocaleCookies();
  const i18n = await createI18n(locale);
  return await next({ context: { locale, i18n } });
});

export type AppStartContext = NonNullable<
  ReturnType<typeof getGlobalStartContext>
>;

export const startInstance = createStart(() => {
  return {
    defaultSsr: false,
    requestMiddleware: [containerInjectionMiddleware, localeMiddleware],
  };
});
