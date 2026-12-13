import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { githubGitEnvironment } from "./githubGitEnvironment";

const token = "synthetic-'$credential";
const repository = "Example/Project";

describe("command-scoped Git credentials", () => {
  let cwd: string;
  let env: Record<string, string>;

  function credential(
    operation: string,
    url: string,
    scoped = true,
    fields = "",
  ) {
    return spawnSync("/usr/bin/git", ["credential", operation], {
      cwd,
      env: { ...env, ...(scoped && githubGitEnvironment(token, repository)) },
      input: `url=${url}\n${fields}\n`,
      encoding: "utf8",
      timeout: 5000,
    });
  }

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "git-credential-"));
    env = {
      HOME: cwd,
      PATH: "/usr/bin:/bin",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    execFileSync("/usr/bin/git", ["init", "--quiet"], { cwd, env });
    execFileSync("/usr/bin/git", ["config", "credential.helper", "store"], {
      cwd,
      env,
    });
  });
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it.each([
    "https://github.com/Example/Project",
    "https://github.com/EXAMPLE/project.GIT",
    "https://GITHUB.COM/example/project",
    "https://github.com:443/example/project",
  ])("fills %s", (url) => {
    const result = credential("fill", url);
    expect(result.status).toBe(0);
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining(["username=x-access-token", `password=${token}`]),
    );
  });

  it.each([
    "http://github.com/example/project",
    "https://github.com.example.org/example/project",
    "https://github.com:8443/example/project",
    "https://github.com/example/project/subpath",
    "https://github.com/example/project-fork",
    "https://github.com/another/project",
    "https://github.com/",
  ])("declines %s without falling back to stored credentials", (url) => {
    expect(
      credential("approve", url, false, "username=user\npassword=ambient\n")
        .status,
    ).toBe(0);
    expect(credential("fill", url, false).stdout).toContain("password=ambient");
    const result = credential("fill", url);
    expect(result.status).toBe(128);
    expect(result.stdout).toBe("");
  });

  it("neither stores a credential nor erases an ambient one", () => {
    const url = "https://github.com/example/project";
    const fields = `username=x-access-token\npassword=${token}\n`;
    expect(credential("approve", url, true, fields).status).toBe(0);
    expect(credential("fill", url, false).status).toBe(128);
    expect(
      credential("approve", url, false, "username=user\npassword=ambient\n")
        .status,
    ).toBe(0);
    expect(credential("reject", url).status).toBe(0);
    expect(credential("fill", url, false).stdout).toContain("password=ambient");
  });
});
