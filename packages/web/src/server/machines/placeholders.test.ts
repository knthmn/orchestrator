import pino from "pino";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type PlaceholderGrant,
  PlaceholderRegistry,
} from "@/server/machines/placeholders";

const token = "synthetic-provider-token";
const owner = "machine:agent-1";
const logger = pino({ level: "silent" });

function grant(overrides: Partial<PlaceholderGrant> = {}): PlaceholderGrant {
  return {
    agentId: "agent-1",
    connectionId: "connection-1",
    token,
    hosts: ["api.github.com", "uploads.github.com", "github.com"],
    headers: ["authorization"],
    repositoryPath: "octo/repo",
    allowed: () => Promise.resolve(true),
    ...overrides,
  };
}

async function send(
  registry: PlaceholderRegistry,
  url: string,
  headers: Record<string, string>,
  init: RequestInit = {},
  machine = owner,
) {
  const onRequest = registry.hooks(machine, logger).onRequest;
  if (onRequest === undefined) throw new Error("no hook");
  const request = new Request(url, { ...init, headers });
  const result = await onRequest(request);
  return result ?? request;
}

function basic(user: string, password: string) {
  return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
}

describe("PlaceholderRegistry", () => {
  it("substitutes the token in the auth header on an allowed HTTPS origin", async () => {
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(owner, grant());
    expect(issued.value).not.toContain(token);
    const result = await send(registry, "https://api.github.com/user", {
      authorization: `token ${issued.value}`,
    });
    expect(result).toBeInstanceOf(Request);
    expect((result as Request).headers.get("authorization")).toBe(
      `token ${token}`,
    );
  });

  it("re-encodes Basic auth for git", async () => {
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(owner, grant());
    const result = (await send(
      registry,
      "https://github.com/octo/repo.git/info/refs?service=git-upload-pack",
      { authorization: basic("x-access-token", issued.value) },
    )) as Request;
    expect(result.headers.get("authorization")).toBe(
      basic("x-access-token", token),
    );
  });

  it("leaves requests without a placeholder unchanged", async () => {
    const registry = new PlaceholderRegistry();
    registry.issue(owner, grant());
    const onRequest = registry.hooks(owner, logger).onRequest;
    const request = new Request("https://registry.npmjs.org/x", {
      headers: { authorization: "Bearer other" },
    });
    expect(await onRequest?.(request)).toBeUndefined();
  });

  it.each([
    ["another host", "https://example.com/", "authorization"],
    ["plain HTTP", "http://api.github.com/user", "authorization"],
    ["another port", "https://api.github.com:8443/user", "authorization"],
    [
      "another repository",
      "https://github.com/octo/other.git/info/refs",
      "authorization",
    ],
  ])("does not substitute on %s", async (_name, url, header) => {
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(owner, grant());
    const result = (await send(registry, url, {
      [header]: `token ${issued.value}`,
    })) as Request;
    expect(result.headers.get(header)).toBeNull();
  });

  it("rejects placeholders outside the auth header, query or body", async () => {
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(owner, grant());
    const header = await send(registry, "https://api.github.com/user", {
      "x-other": issued.value,
    });
    expect(header).toBeInstanceOf(Response);
    expect((header as Response).status).toBe(403);
    const query = await send(
      registry,
      `https://api.github.com/user?access_token=${issued.value}`,
      {},
    );
    expect((query as Response).status).toBe(403);
    const escaped = await send(
      registry,
      `https://api.github.com/user?a=%E0%A4%A&b=${issued.value.replace("_", "%5f")}`,
      { authorization: `token ${issued.value}` },
    );
    expect((escaped as Response).status).toBe(403);
    const body = (await send(
      registry,
      "https://api.github.com/user",
      { authorization: `token ${issued.value}` },
      { method: "POST", body: issued.value },
    )) as Request;
    expect(await body.text()).toBe(issued.value);
  });

  it("rejects placeholders after release, on another machine and after revocation", async () => {
    const registry = new PlaceholderRegistry();
    const released = registry.issue(owner, grant());
    released.release();
    const ended = await send(registry, "https://api.github.com/user", {
      authorization: `token ${released.value}`,
    });
    expect((ended as Response).status).toBe(403);

    const other = registry.issue(owner, grant());
    const foreign = await send(
      registry,
      "https://api.github.com/user",
      { authorization: `token ${other.value}` },
      {},
      "machine:agent-2",
    );
    expect((foreign as Response).status).toBe(403);

    let allowed = true;
    const allowedCheck = vi.fn(() => Promise.resolve(allowed));
    const revocable = registry.issue(owner, grant({ allowed: allowedCheck }));
    const first = (await send(registry, "https://api.github.com/user", {
      authorization: `token ${revocable.value}`,
    })) as Request;
    expect(first.headers.get("authorization")).toBe(`token ${token}`);
    allowed = false;
    const second = await send(registry, "https://api.github.com/user", {
      authorization: `token ${revocable.value}`,
    });
    expect((second as Response).status).toBe(403);
    allowed = true;
    const third = await send(registry, "https://api.github.com/user", {
      authorization: `token ${revocable.value}`,
    });
    expect((third as Response).status).toBe(403);
    expect(allowedCheck).toHaveBeenCalledTimes(2);
  });

  it("expires placeholders and releases a machine's placeholders when it stops", async () => {
    let now = 0;
    const registry = new PlaceholderRegistry(() => now);
    const expiring = registry.issue(owner, grant());
    now = 10 * 60_000;
    const expired = await send(registry, "https://api.github.com/user", {
      authorization: `token ${expiring.value}`,
    });
    expect((expired as Response).status).toBe(403);
    registry.issue(owner, grant());
    expect(registry.active(owner)).toBe(1);
    registry.releaseOwner(owner);
    expect(registry.active(owner)).toBe(0);
  });

  it("strips a real token from any header on a disallowed origin", async () => {
    const registry = new PlaceholderRegistry();
    registry.issue(
      owner,
      grant({ hosts: ["gitlab.com"], headers: ["private-token"] }),
    );
    const result = (await send(registry, "https://example.com/next", {
      "private-token": token,
      accept: "application/json",
    })) as Request;
    expect(result.headers.get("private-token")).toBeNull();
    expect(result.headers.get("accept")).toBe("application/json");
  });

  it("substitutes Private-Token for GitLab only where allowed", async () => {
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(
      owner,
      grant({
        hosts: ["gitlab.com"],
        headers: ["authorization", "private-token"],
      }),
    );
    const result = (await send(registry, "https://gitlab.com/api/v4/user", {
      "private-token": issued.value,
    })) as Request;
    expect(result.headers.get("private-token")).toBe(token);
  });

  it("keeps two GitLab connections on different hosts apart", async () => {
    const registry = new PlaceholderRegistry();
    const gitlab = { headers: ["authorization", "private-token"] };
    const hosted = registry.issue(
      owner,
      grant({ ...gitlab, connectionId: "hosted", hosts: ["gitlab.com"] }),
    );
    const ownToken = "synthetic-self-hosted-token";
    const own = registry.issue(
      owner,
      grant({
        ...gitlab,
        connectionId: "own",
        token: ownToken,
        hosts: ["gitlab.example.com"],
      }),
    );
    const header = async (url: string, value: string) => {
      const result = await send(registry, url, { "private-token": value });
      return result instanceof Response
        ? result.status
        : result.headers.get("private-token");
    };
    expect(
      await header("https://gitlab.example.com/api/v4/user", own.value),
    ).toBe(ownToken);
    expect(await header("https://gitlab.com/api/v4/user", hosted.value)).toBe(
      token,
    );
    expect(
      await header("https://gitlab.com/api/v4/user", own.value),
    ).toBeNull();
    expect(
      await header("https://gitlab.example.com/api/v4/user", hosted.value),
    ).toBeNull();
    expect(
      await header("https://gitlab.example.com:8443/api/v4/user", own.value),
    ).toBeNull();
    expect(await header("https://gitlab.com/redirected", ownToken)).toBeNull();
    expect(
      await header("https://gitlab.example.com/redirected", token),
    ).toBeNull();
  });

  it("logs placeholder requests without credentials or queries", async () => {
    const lines: string[] = [];
    const recording = pino(
      { level: "info" },
      { write: (line: string) => lines.push(line) },
    );
    const registry = new PlaceholderRegistry();
    const issued = registry.issue(owner, grant());
    const onRequest = registry.hooks(owner, recording).onRequest;
    await onRequest?.(
      new Request("https://api.github.com/repos/octo/repo?secret=1", {
        headers: { authorization: `token ${issued.value}` },
      }),
    );
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry).toMatchObject({
      actorId: "agent-1",
      integrationId: "connection-1",
      callId: issued.callId,
      method: "GET",
      host: "api.github.com",
      path: "/repos/octo/repo",
      outcome: "allowed",
    });
    expect(lines[0]).not.toContain(token);
    expect(lines[0]).not.toContain(issued.value);
    expect(lines[0]).not.toContain("secret=1");
    await onRequest?.(
      new Request(`https://api.github.com/x/${issued.value}`, {
        headers: { authorization: `token ${issued.value}` },
      }),
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("[placeholder]");
    expect(lines[1]).not.toContain(issued.value);
  });
});
