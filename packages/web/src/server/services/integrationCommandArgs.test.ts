import { describe, it, expect } from "vite-plus/test";

import { commandInvocation } from "./integrationCommandArgs";
const repository = "example/repo";

describe("integration client arguments", () => {
  it("passes literal arguments to fixed executables without interpreting options or shell syntax", () => {
    const args = [
      "--custom-flag",
      "alias.name=!example",
      "a b",
      "",
      "$(fixture)",
    ];
    for (const client of ["git", "gh"] as const) {
      expect(
        commandInvocation(client, { repository, cwd: "/work/example", args })
          ?.argv,
      ).toEqual([`/usr/bin/${client}`, ...args]);
      expect(
        commandInvocation(client, { repository, cwd: "/work", args: [] })?.argv,
      ).toEqual([`/usr/bin/${client}`]);
      expect(
        commandInvocation(client, { repository, args, cwd: "relative" }),
      ).toBeUndefined();
      expect(
        commandInvocation(client, {
          repository: "../elsewhere",
          args,
          cwd: "/work",
        }),
      ).toBeUndefined();
    }
    expect(commandInvocation("git", { repository, args })).toBeUndefined();
    expect(commandInvocation("gh", { repository, args })).toBeDefined();
    expect(commandInvocation("gh", { repository })).toBeUndefined();
    expect(
      commandInvocation("gh", { repository, args: ["a\0b"] }),
    ).toBeUndefined();
    expect(
      commandInvocation("gh", { repository, args: ["a".repeat(32769)] }),
    ).toBeUndefined();
    expect(
      commandInvocation("gh", {
        repository,
        args: Array<string>(257).fill(""),
      }),
    ).toBeUndefined();
  });
  it.each(["gh", "git"] as const)(
    "accepts an Enterprise Managed User repository for %s",
    (client) => {
      const repository = "alice_acme/project";
      expect(
        commandInvocation(client, {
          repository,
          cwd: "/work/project",
          args: [],
        }),
      ).toMatchObject({ repository });
    },
  );
  it("keeps Notion paths, methods and inline JSON restricted to the public API", () => {
    const args = [
      "api",
      "v1/search",
      "--method",
      "POST",
      "--data",
      '{"query":"a page"}',
    ];
    expect(commandInvocation("notion", { args })?.argv).toEqual([
      "/usr/local/bin/ntn",
      ...args,
    ]);
    for (const invalid of [
      ["login"],
      ["api", "//example.com"],
      ["api", "v1/oauth/token"],
      ["api", "v1/pages", "--data", "@file"],
    ])
      expect(commandInvocation("notion", { args: invalid })).toBeUndefined();
    expect(commandInvocation("notion", { args, cwd: "/work" })).toBeUndefined();
  });
  it("runs glab and GitLab Git with literal arguments, an optional project and an absolute cwd", () => {
    const args = ["mr", "list", "$(fixture)"];
    expect(commandInvocation("glab", { args })?.argv).toEqual([
      "/usr/bin/glab",
      ...args,
    ]);
    expect(
      commandInvocation("glab", { args, repository: "acme/sub/widgets" }),
    ).toMatchObject({ operation: "glab", project: "acme/sub/widgets" });
    expect(
      commandInvocation("gitlab_git", { args, cwd: "/work/widgets" }),
    ).toMatchObject({
      operation: "gitlab_git",
      argv: ["/usr/bin/git", ...args],
      cwd: "/work/widgets",
    });
    expect(commandInvocation("gitlab_git", { args })).toBeUndefined();
    expect(
      commandInvocation("gitlab_git", {
        args,
        cwd: "/work/widgets",
        repository: "acme/widgets",
      }),
    ).toBeUndefined();
    for (const repository of ["widgets", "acme/../x", "acme/./x", "a b/c"])
      expect(commandInvocation("glab", { args, repository })).toBeUndefined();
    expect(
      commandInvocation("glab", { args, cwd: "relative" }),
    ).toBeUndefined();
    expect(
      commandInvocation("glab", {
        args,
        permission: "admin",
      } as Parameters<typeof commandInvocation>[1]),
    ).toBeUndefined();
  });
});
