import { dirname } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { claudeCodeStatus } from "@/server/models/claudeCodeStatus";
import { createFakeClaude } from "@/server/testFakeClaude";

describe("claudeCodeStatus", () => {
  it("reports the version of an installed claude", async () => {
    expect(await claudeCodeStatus(createFakeClaude().command)).toEqual({
      found: true,
      version: "9.9.9",
    });
  });

  it("finds claude on PATH", async () => {
    const fake = createFakeClaude();
    const path = process.env["PATH"];
    process.env["PATH"] = `${dirname(fake.command)}:${path ?? ""}`;
    try {
      expect(await claudeCodeStatus("claude")).toEqual({
        found: true,
        version: "9.9.9",
      });
    } finally {
      process.env["PATH"] = path;
    }
  });

  it("reports a missing claude", async () => {
    expect(await claudeCodeStatus("/nonexistent/claude")).toEqual({
      found: false,
      version: null,
    });
    expect(await claudeCodeStatus("no-such-claude-command")).toEqual({
      found: false,
      version: null,
    });
  });
});
