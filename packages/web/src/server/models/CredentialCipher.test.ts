import { describe, expect, it } from "vite-plus/test";

import {
  CredentialCipher,
  CredentialUnreadableError,
} from "@/server/models/CredentialCipher";

describe("CredentialCipher", () => {
  it("decrypts what it encrypted with a key and an info", () => {
    const cipher = new CredentialCipher(Buffer.alloc(32, 1), "agent-secrets");
    const sealed = cipher.encrypt("ghp_secret", "secret-id");

    expect(sealed).not.toContain("ghp_secret");
    expect(cipher.decrypt(sealed, "secret-id")).toBe("ghp_secret");
  });

  it("fails with another key, info or context", () => {
    const sealed = new CredentialCipher(
      Buffer.alloc(32, 1),
      "agent-secrets",
    ).encrypt("ghp_secret", "secret-id");

    expect(() =>
      new CredentialCipher(Buffer.alloc(32, 2), "agent-secrets").decrypt(
        sealed,
        "secret-id",
      ),
    ).toThrow(CredentialUnreadableError);
    expect(() =>
      new CredentialCipher(Buffer.alloc(32, 1)).decrypt(sealed, "secret-id"),
    ).toThrow(CredentialUnreadableError);
    expect(() =>
      new CredentialCipher(Buffer.alloc(32, 1), "agent-secrets").decrypt(
        sealed,
        "other-id",
      ),
    ).toThrow(CredentialUnreadableError);
  });
});
