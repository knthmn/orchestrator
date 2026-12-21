import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { gitlabGitEnvironment, glabEnvironment } from "./gitlabGitEnvironment";

const token = "synthetic-'$credential";

describe("command-scoped GitLab Git credentials", () => {
  let cwd: string;
  let env: Record<string, string>;

  function credential(
    operation: string,
    url: string,
    scoped = true,
    fields = "",
    host = "gitlab.com",
  ) {
    return spawnSync("/usr/bin/git", ["credential", operation], {
      cwd,
      env: { ...env, ...(scoped && gitlabGitEnvironment(token, host)) },
      input: `url=${url}\n${fields}\n`,
      encoding: "utf8",
      timeout: 5000,
    });
  }

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "gitlab-credential-"));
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
    "https://gitlab.com/acme/widgets.git",
    "https://GITLAB.COM/acme/sub/group/widgets",
    "https://gitlab.com:443/acme/widgets",
  ])("fills %s", (url) => {
    const result = credential("fill", url);
    expect(result.status).toBe(0);
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining(["username=oauth2", `password=${token}`]),
    );
  });

  it.each([
    "http://gitlab.com/acme/widgets",
    "https://gitlab.com.example.org/acme/widgets",
    "https://gitlab.example.com/acme/widgets",
    "https://gitlab.com:8443/acme/widgets",
    "https://github.com/acme/widgets",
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
    const url = "https://gitlab.com/acme/widgets";
    const fields = `username=oauth2\npassword=${token}\n`;
    expect(credential("approve", url, true, fields).status).toBe(0);
    expect(credential("fill", url, false).status).toBe(128);
    expect(
      credential("approve", url, false, "username=user\npassword=ambient\n")
        .status,
    ).toBe(0);
    expect(credential("reject", url).status).toBe(0);
    expect(credential("fill", url, false).stdout).toContain("password=ambient");
  });

  it.each([
    "https://gitlab.example.com/acme/widgets.git",
    "https://GitLab.Example.com:443/acme/widgets",
  ])("fills %s for a self-hosted connection", (url) => {
    const result = credential("fill", url, true, "", "gitlab.example.com");
    expect(result.status).toBe(0);
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining(["username=oauth2", `password=${token}`]),
    );
  });

  it.each([
    "https://gitlab.com/acme/widgets",
    "http://gitlab.example.com/acme/widgets",
    "https://gitlab.example.com:8443/acme/widgets",
    "https://gitlab.example.com.evil.example/acme/widgets",
    "https://other.example.com/acme/widgets",
  ])("gives a self-hosted credential nothing for %s", (url) => {
    const result = credential("fill", url, true, "", "gitlab.example.com");
    expect(result.status).toBe(128);
    expect(result.stdout).toBe("");
  });

  it("refuses a malformed host", () => {
    for (const host of [
      "",
      "gitlab",
      "a b.example",
      'x".example',
      "gitlab.example.com:443",
    ])
      expect(() => gitlabGitEnvironment("t", host)).toThrow();
  });

  it("pins glab to the connection's host with an isolated configuration", () => {
    expect(
      glabEnvironment("t", "gitlab.example.com", "/tmp/home", "acme/widgets"),
    ).toMatchObject({
      GITLAB_HOST: "gitlab.example.com",
    });
    expect(
      glabEnvironment("t", "gitlab.com", "/tmp/home", "acme/widgets"),
    ).toMatchObject({
      GITLAB_TOKEN: "t",
      GITLAB_HOST: "gitlab.com",
      GITLAB_REPO: "acme/widgets",
      GLAB_CONFIG_DIR: "/tmp/home",
      GLAB_NO_PROMPT: "1",
      GLAB_SEND_TELEMETRY: "false",
    });
    expect(
      glabEnvironment("t", "gitlab.com", "/tmp/home", undefined),
    ).not.toHaveProperty("GITLAB_REPO");
    expect(() => gitlabGitEnvironment("a\nb", "gitlab.com")).toThrow();
  });
});
