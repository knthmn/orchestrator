import { eq } from "drizzle-orm";
import { isValidElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { getAuth } from "@/server/auth";
import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import type { EmailAdapter } from "@/server/services/EmailAdapter";
import { useTestDependencies } from "@/server/testUtils";

vi.mock("@/lib/lingui", async (importOriginal) => {
  const { setupI18n } = await import("@lingui/core");
  const i18n = setupI18n({ locale: "en", messages: { en: {} } });
  return {
    ...(await importOriginal<typeof import("@/lib/lingui")>()),
    getI18n: () => i18n,
  };
});

type SentEmail = Parameters<EmailAdapter["sendEmail"]>[0];

describe("auth sign-up", () => {
  const { getContainer } = useTestDependencies();

  beforeAll(async () => {
    await getContainer().cradle.database.insert(userTable).values({
      id: "user-1",
      name: "Ann",
      email: "ann@example.com",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  function createAuth(disableSignUp?: boolean) {
    const sent: SentEmail[] = [];
    const { database, logger } = getContainer().cradle;
    const email = {
      sendEmail: (args: SentEmail) => {
        sent.push(args);
        return Promise.resolve("message-id");
      },
    } as unknown as EmailAdapter;
    const auth = getAuth({ database, logger, email } as Cradle, {
      authSecret: "test-auth-secret-that-is-long-enough",
      disableSignUp,
      origin: "https://test.local",
      rateLimit: false,
      systemEmailFrom: "test@localhost",
    });
    return { auth, sent };
  }

  function otpOf(email: SentEmail | undefined): string {
    const body = email?.body;
    if (!isValidElement<{ otp: string }>(body)) {
      throw new Error("The email has no OTP");
    }
    return body.props.otp;
  }

  async function findUser(email: string) {
    return await getContainer()
      .cradle.database.select()
      .from(userTable)
      .where(eq(userTable.email, email));
  }

  it("sends no code to an unknown address by default", async () => {
    const { auth, sent } = createAuth();

    const result = await auth.api.sendVerificationOTP({
      body: { email: "stranger@example.com", type: "sign-in" },
    });

    expect(result).toEqual({ success: true });
    expect(sent).toEqual([]);
    expect(await findUser("stranger@example.com")).toEqual([]);
  });

  it("signs in an existing user when sign-up is disabled", async () => {
    const { auth, sent } = createAuth(true);

    await auth.api.sendVerificationOTP({
      body: { email: "ann@example.com", type: "sign-in" },
    });
    const result = await auth.api.signInEmailOTP({
      body: { email: "ann@example.com", otp: otpOf(sent[0]) },
    });

    expect(sent).toHaveLength(1);
    expect(result.user.id).toBe("user-1");
  });

  it("creates a user when sign-up is enabled", async () => {
    const { auth, sent } = createAuth(false);

    await auth.api.sendVerificationOTP({
      body: { email: "new@example.com", type: "sign-in" },
    });
    const result = await auth.api.signInEmailOTP({
      body: { email: "new@example.com", otp: otpOf(sent[0]) },
    });

    expect(result.user.email).toBe("new@example.com");
    expect(await findUser("new@example.com")).toHaveLength(1);
  });
});
