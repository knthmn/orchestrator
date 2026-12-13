import { describe, it, expect } from "vite-plus/test";

import { commandInvocation } from "./integrationCommandArgs";

const repository = "example/repo";
const endpoint = "repos/example/repo/issues";
describe("supported integration commands", () => {
  it("constructs a release listing and a repository-bound REST API write", () => {
    expect(
      commandInvocation("github", { repository, args: ["release", "list"] }),
    ).toEqual({
      argv: ["/usr/bin/gh", "release", "list", "--repo", repository],
      permission: "contents:read",
      operation: "release",
    });
    const args = [
      "api",
      endpoint,
      "-X",
      "POST",
      "-f",
      "title=Example issue with spaces",
    ];
    expect(
      commandInvocation("github", {
        repository,
        permission: "issues:write",
        args,
      }),
    ).toEqual({
      argv: ["/usr/bin/gh", ...args],
      permission: "issues:write",
      operation: "api",
    });
    expect(
      commandInvocation("github", {
        repository,
        permission: "issues:read",
        args,
      }),
    ).toBeUndefined();
  });
  it("passes inline JSON to the public Notion API as one argument", () => {
    const args = [
      "api",
      "v1/search",
      "--method",
      "POST",
      "--data",
      '{"query":"a page"}',
    ];
    expect(commandInvocation("notion", { args })).toEqual({
      argv: ["/usr/local/bin/ntn", ...args],
      operation: "api",
    });
  });
  it("rejects auth management, host overrides, arbitrary headers, paths, and mismatched repository references", () => {
    for (const args of [
      ["auth", "status"],
      ["api", "https://example.com"],
      ["api", endpoint, "--hostname", "example.com"],
      ["api", endpoint, "-H", "X-Test: true"],
      ["api", "repos/example/other/issues"],
      ["api", "repos/example/repo/issues/../contents"],
    ])
      expect(commandInvocation("github", { repository, args })).toBeUndefined();
    for (const args of [
      ["login"],
      ["api", "v1/oauth/token"],
      ["api", "//example.com"],
      ["api", "v1/pages", "--data", "@file"],
    ])
      expect(commandInvocation("notion", { args })).toBeUndefined();
  });
});
