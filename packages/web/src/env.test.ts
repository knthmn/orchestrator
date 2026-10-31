import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { getServerEnv } from "@/env";

const required = {
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/postgres",
  DATA_DIR: "data",
  EMAIL_CONNECTION_URL: "smtp://localhost:1025",
  SYSTEM_EMAIL_FROM: "test@example.com",
  AUTH_SECRET: "a-test-secret-that-is-long-enough-0123",
};

describe("getServerEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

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
});
