import { describe, expect, it } from "vite-plus/test";

import { redact } from "@/server/models/errorText";

describe("redact", () => {
  it("replaces every secret before it shortens the text", () => {
    const secret = "sk-secret-value";
    const text = `${"x".repeat(495)}${secret} and ${secret}`;

    const result = redact(text, [secret]);

    expect(result).toBe(`${"x".repeat(495)}[reda`);
  });
});
