import { msg } from "@lingui/core/macro";
import { betterAuth, type Logger as BetterAuthLogger } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins";
import { nanoid } from "nanoid";
import type { Logger } from "pino";

import { OtpEmail } from "@/email/OtpEmail";
import { getI18n } from "@/lib/lingui";
import type { Cradle } from "@/server/cradle";

import { schema } from "./database/schema";

export const getAuth = (
  deps: Cradle,
  options: {
    authSecret: string;
    disableSignUp?: boolean | undefined;
    origin: string;
    rateLimit?: boolean;
    systemEmailFrom: string;
    trustedProxies?: string[];
  },
) =>
  betterAuth({
    baseURL: options.origin,
    trustedOrigins: [options.origin],
    database: drizzleAdapter(deps.database, {
      provider: "pg",
      schema: schema,
    }),
    rateLimit: {
      enabled: options.rateLimit ?? true,
      storage: "database",
    },
    advanced: {
      database: {
        generateId: () => nanoid(),
      },
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for"],
        trustedProxies: options.trustedProxies ?? [],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
    },
    plugins: [
      emailOTP({
        disableSignUp: options.disableSignUp ?? true,
        expiresIn: 60 * 5,
        otpLength: 6,
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== "sign-in") {
            throw Error(`No email template for this OTP type ${type}`);
          }

          const i18n = getI18n();
          await deps.email.sendEmail({
            from: options.systemEmailFrom,
            to: email,
            body: <OtpEmail otp={otp} baseUrl={options.origin} i18n={i18n} />,
            subject: i18n.t(msg`Your sign-in code for Agent Orchestrator`),
          });
        },
      }),
    ],
    secret: options.authSecret,
    logger: getLogger(deps.logger),
  });

function getLogger(pino: Logger): BetterAuthLogger {
  const childLogger = pino.child({ service: "auth" });
  return {
    // Better Auth passes errors as trailing arguments, which pino would drop
    // because the message carries no format placeholders.
    log: (level, message, ...args) => {
      const err = args.find((arg) => arg instanceof Error);
      const rest = args.filter((arg) => !(arg instanceof Error));
      childLogger[level](
        { err, ...(rest.length > 0 ? { args: rest } : {}) },
        message,
      );
    },
  };
}

export type Auth = ReturnType<typeof getAuth>;
export type AuthUser = Auth["$Infer"]["Session"]["user"];
export type Session = Auth["$Infer"]["Session"];
