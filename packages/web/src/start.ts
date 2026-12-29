import { resolve } from "node:path";

import {
  createMiddleware,
  createServerOnlyFn,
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
import { getSharedRunner } from "@/server/machines/sharedRunner";
import {
  CredentialCipher,
  CredentialUnreadableError,
} from "@/server/models/CredentialCipher";
import { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import { serviceRegistrations } from "@/server/services/registrations";
import { SecretKeyError } from "@/server/services/SecretService";
import { onShutdown } from "@/server/shutdown";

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
    dataDir: asValue(resolve(env.DATA_DIR)),
    claudeCommand: asValue(env.CLAUDE_PATH ?? "claude"),
    runner: asValue(
      getSharedRunner(logger, env.DATA_DIR, (owners) =>
        container.cradle.agents.idleOwners(owners),
      ),
    ),
    email: asFunction(
      () =>
        new EmailAdapter({
          connectionUrl: env.EMAIL_CONNECTION_URL,
        }),
    ).singleton(),
    secretCipher: asValue(
      new CredentialCipher(env.SECRETS_ENCRYPTION_KEY, "agent-secrets"),
    ),
    modelCredentials: asFunction(
      (deps: Cradle) =>
        new PostgresCredentialStore(
          deps.database,
          new CredentialCipher(env.AUTH_SECRET),
        ),
    ).singleton(),
    auth: asFunction((deps: Cradle) =>
      getAuth(deps, {
        authSecret: env.AUTH_SECRET,
        disableSignUp: env.AUTH_DISABLE_SIGN_UP,
        origin: env.ORIGIN,
        rateLimit: env.AUTH_RATE_LIMIT,
        systemEmailFrom: env.SYSTEM_EMAIL_FROM,
        trustedProxies: env.TRUSTED_PROXIES,
      }),
    ).singleton(),
  });

  return container;
}

declare global {
  var stopTriggerScheduler: (() => Promise<void>) | undefined;
}

const container = getContainerFromEnv();

const startTriggerScheduler = createServerOnlyFn(() => {
  void container.cradle.docs.start().catch((error: unknown) => {
    container.cradle.logger.error(error, "The docs did not load");
  });
  void container.cradle.integrationClis.start().catch((error: unknown) => {
    container.cradle.logger.error(
      error,
      "The integration clients did not load",
    );
  });
  void globalThis.stopTriggerScheduler?.();
  container.cradle.triggerScheduler.start();
  container.cradle.gmailInbound.start();
  globalThis.stopTriggerScheduler = async () => {
    container.cradle.gmailInbound.stop();
    await Promise.all([
      container.cradle.triggerScheduler.stop(),
      container.cradle.modelQuota.stop(),
    ]);
  };
});
if (typeof window === "undefined") startTriggerScheduler();
let shutdownHookAdded = false;
let secretsChecked: Promise<void> | undefined;
let skillsStarted: Promise<void> | undefined;
let docsStarted: Promise<void> | undefined;
let accountsRead: Promise<void> | undefined;

const containerInjectionMiddleware = createMiddleware().server(
  async ({ next }) => {
    if (!shutdownHookAdded) {
      shutdownHookAdded = true;
      container.cradle.attachments.start();
      container.cradle.metrics.start();
      container.cradle.modelQuota.start();
      container.cradle.metricsSampler.start();
      onShutdown(container.cradle.logger, async () => {
        container.cradle.runner.stopAdmission();
        container.cradle.attachments.stop();
        await container.cradle.modelQuota.stop();
        await container.cradle.metricsSampler.stop();
        await container.cradle.triggerScheduler.stop();
        try {
          await container.cradle.agentSessions.close();
        } finally {
          try {
            await container.cradle.skills.flush();
          } finally {
            try {
              await container.cradle.metrics.stop();
            } finally {
              await container.cradle.runner.close();
            }
          }
        }
      });
    }
    secretsChecked ??= Promise.all([
      container.cradle.secrets.loadRedactions(),
      container.cradle.integrations.verifyCredentialKey(),
      container.cradle.oauth.verifyKey(),
    ])
      .then(() => undefined)
      .catch((error: unknown) => {
        if (
          error instanceof SecretKeyError ||
          error instanceof CredentialUnreadableError
        ) {
          container.cradle.logger.fatal(
            error,
            "The stored secrets cannot be read. Check SECRETS_ENCRYPTION_KEY",
          );
          process.exit(1);
        }
        secretsChecked = undefined;
        throw error;
      });
    await secretsChecked;
    accountsRead ??= container.cradle.integrations
      .readMissingAccounts()
      .catch((error: unknown) => {
        container.cradle.logger.error(
          error,
          "The accounts of the connections could not be read",
        );
      });
    skillsStarted ??= container.cradle.skills
      .start()
      .catch((error: unknown) => {
        skillsStarted = undefined;
        container.cradle.logger.error(error, "The skills did not load");
      });
    docsStarted ??= container.cradle.docs.start().catch((error: unknown) => {
      docsStarted = undefined;
      container.cradle.logger.error(error, "The docs did not load");
    });
    void Promise.all([skillsStarted, docsStarted]).then(() =>
      container.cradle.agentSessions.resumeInterruptedIfDue(),
    );
    return next({ context: { container } });
  },
);

const localeMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    const webhook = new URL(request.url).pathname.startsWith("/api/webhooks/");
    const locale = webhook ? "en" : handleRequestLocaleCookies();
    const i18n = await createI18n(locale);
    return await next({ context: { locale, i18n } });
  },
);

export type AppStartContext = NonNullable<
  ReturnType<typeof getGlobalStartContext>
>;

export const startInstance = createStart(() => {
  return {
    defaultSsr: false,
    requestMiddleware: [containerInjectionMiddleware, localeMiddleware],
  };
});
