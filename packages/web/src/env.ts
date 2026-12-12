import * as z from "zod";

import { sharedEnv } from "@/shared-env";

const trustedProxySchema = z.union([
  z.ipv4(),
  z.ipv6(),
  z.cidrv4(),
  z.cidrv6(),
]);

const envSchema = z.object({
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .optional(),
  DATABASE_URL: z.url({ protocol: /^postgres/ }),
  DATA_DIR: z.string().trim().min(1),
  EXPERIMENTAL_GUEST_WORKSPACE_FOR_NEW_AGENTS: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  CLAUDE_PATH: z.string().trim().min(1).optional(),
  EMAIL_CONNECTION_URL: z.union([
    z.url({ protocol: /^smtps?$/ }),
    z
      .url({ protocol: /^ses$/ })
      .refine((value) => new URL(value).hostname.length > 0, {
        message:
          "SES URLs must include a region hostname, e.g. ses://us-east-1",
      }),
  ]),
  SYSTEM_EMAIL_FROM: z.string().refine(
    (value) => {
      // Accept a bare address ("no-reply@example.com") or a display-name
      // form ("Example <no-reply@example.com>").
      const address = value.includes("<")
        ? /<([^>]+)>/.exec(value)?.[1]
        : value;
      return address !== undefined && z.email().safeParse(address).success;
    },
    { message: "Must be an email or 'Name <email>' address" },
  ),
  AUTH_SECRET: z.string().min(32),
  SECRETS_ENCRYPTION_KEY: z
    .string({ error: "SECRETS_ENCRYPTION_KEY must be set" })
    .transform((value, context) => {
      const key = Buffer.from(value.trim(), "base64");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value.trim()) || key.length !== 32) {
        context.addIssue({
          code: "custom",
          message: "SECRETS_ENCRYPTION_KEY must be the base64 of 32 bytes",
          input: "",
        });
        return z.NEVER;
      }
      return key;
    }),
  AUTH_DISABLE_SIGN_UP: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value !== "false"),
  // Only test suites should ever turn this off.
  AUTH_RATE_LIMIT: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value !== "false"),
  TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined
        ? []
        : value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0),
    )
    .pipe(z.array(trustedProxySchema)),
});

export function getServerEnv() {
  const env = envSchema.parse({
    ...process.env,
  });

  if (
    process.env["NODE_ENV"] === "production" &&
    env.TRUSTED_PROXIES.length === 0
  ) {
    throw new Error("TRUSTED_PROXIES must be set for production.");
  }

  return {
    ...env,
    ...sharedEnv,
  };
}
