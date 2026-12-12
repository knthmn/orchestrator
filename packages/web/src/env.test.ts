import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { getServerEnv } from "@/env";

const required = {
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/postgres",
  DATA_DIR: "data",
  EMAIL_CONNECTION_URL: "smtp://localhost:1025",
  SYSTEM_EMAIL_FROM: "test@example.com",
  AUTH_SECRET: "a-test-secret-that-is-long-enough-0123",
  SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

function stub(overrides: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries({ ...required, ...overrides })) {
    vi.stubEnv(name, value);
  }
}

describe("getServerEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    [undefined, false],
    ["false", false],
    ["true", true],
  ])(
    "sets new-agent experimental workspace enrollment for %s",
    (value, expected) => {
      stub({ EXPERIMENTAL_GUEST_WORKSPACE_FOR_NEW_AGENTS: value });
      expect(getServerEnv().EXPERIMENTAL_GUEST_WORKSPACE_FOR_NEW_AGENTS).toBe(
        expected,
      );
    },
  );

  it("reads DATA_DIR", () => {
    for (const [name, value] of Object.entries(required)) {
      vi.stubEnv(name, value);
    }

    expect(getServerEnv().DATA_DIR).toBe("data");
  });

  it("rejects a missing DATA_DIR", () => {
    for (const [name, value] of Object.entries(required)) {
      vi.stubEnv(name, name === "DATA_DIR" ? undefined : value);
    }

    expect(() => getServerEnv()).toThrow(/DATA_DIR/);
  });

  it("reads SECRETS_ENCRYPTION_KEY as 32 bytes", () => {
    stub({});

    expect(getServerEnv().SECRETS_ENCRYPTION_KEY).toEqual(Buffer.alloc(32, 7));
  });

  it.each([
    ["missing", undefined],
    ["not base64", "not base64!"],
    ["too short", Buffer.alloc(16).toString("base64")],
    ["too long", Buffer.alloc(33).toString("base64")],
  ])("rejects a %s SECRETS_ENCRYPTION_KEY", (_case, value) => {
    stub({ SECRETS_ENCRYPTION_KEY: value });

    expect(() => getServerEnv()).toThrow(/SECRETS_ENCRYPTION_KEY/);
  });
});
