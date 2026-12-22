import { describe, expect, it, vi } from "vite-plus/test";

import { githubKind } from "@/server/integrations/github";
import { gitlabKind } from "@/server/integrations/gitlab";
import type { IntegrationKind } from "@/server/integrations/kinds";
import { notionKind } from "@/server/integrations/notionKind";
import { planeKind } from "@/server/integrations/plane";
import { callLookup } from "@/server/triggers/handlerSandbox";

const PERSON = "11111111-1111-4111-8111-111111111111";
const plane = {
  workspace: [{ url: "https://plane.example.com", slug: "acme" }],
};

async function lookup(
  kind: IntegrationKind,
  id: string,
  answer: (url: string) => Response,
  options: {
    config?: Record<string, Record<string, string>[]>;
    hosts?: string[];
  } = {},
) {
  const urls: string[] = [];
  const fetch = vi.fn((input: string | URL | Request) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    urls.push(url);
    return Promise.resolve(answer(url));
  });
  const outcome = await callLookup(
    kind.emailSource ?? "",
    { id },
    { credential: "token", config: options.config ?? {} },
    {
      allowedHosts: options.hosts ?? kind.allowedHosts,
      fetch: fetch,
    },
  );
  return { outcome, urls };
}

describe("email lookup", () => {
  it("reads the public email of a GitHub user by numeric ID", async () => {
    const { outcome, urls } = await lookup(githubKind, "42", () =>
      Response.json({ login: "ann", email: "ann@example.test" }),
    );
    expect(outcome).toMatchObject({
      type: "ok",
      value: { result: "ann@example.test" },
    });
    expect(urls).toEqual(["https://api.github.com/user/42"]);
    const hidden = await lookup(githubKind, "42", () =>
      Response.json({ login: "ann", email: null }),
    );
    expect(hidden.outcome).toMatchObject({
      type: "ok",
      value: { result: null },
    });
  });

  it("reads the public email of a GitLab user by numeric ID", async () => {
    const { outcome, urls } = await lookup(gitlabKind, "7", () =>
      Response.json({ username: "ann", public_email: "ann@example.test" }),
    );
    expect(outcome).toMatchObject({
      type: "ok",
      value: { result: "ann@example.test" },
    });
    expect(urls).toEqual(["https://gitlab.com/api/v4/users/7"]);
    const hidden = await lookup(gitlabKind, "7", () =>
      Response.json({
        username: "ann",
        public_email: "",
        email: "ann@example.test",
      }),
    );
    expect(hidden.outcome).toMatchObject({
      type: "ok",
      value: { result: null },
    });
    const broken = await lookup(
      gitlabKind,
      "7",
      () => new Response("<html>busy</html>"),
    );
    expect(broken.outcome).toMatchObject({ type: "error" });
  });

  it("reads a Notion person's email and fails without the capability", async () => {
    const { outcome, urls } = await lookup(notionKind, PERSON, () =>
      Response.json({ type: "person", person: { email: "ann@example.test" } }),
    );
    expect(outcome).toMatchObject({
      type: "ok",
      value: { result: "ann@example.test" },
    });
    expect(urls).toEqual([`https://api.notion.com/v1/users/${PERSON}`]);
    const bot = await lookup(notionKind, PERSON, () =>
      Response.json({ type: "bot", bot: {} }),
    );
    expect(bot.outcome).toMatchObject({ type: "ok", value: { result: null } });
    const denied = await lookup(notionKind, PERSON, () =>
      Response.json({ message: "Insufficient permissions" }, { status: 403 }),
    );
    expect(denied.outcome).toMatchObject({ type: "error" });
  });

  it("finds a Plane member's email in the workspace member list", async () => {
    const { outcome, urls } = await lookup(
      planeKind,
      PERSON,
      () =>
        Response.json([
          { id: "other", email: "bob@example.test" },
          { id: PERSON, email: "ann@example.test" },
        ]),
      { config: plane, hosts: ["plane.example.com"] },
    );
    expect(outcome).toMatchObject({
      type: "ok",
      value: { result: "ann@example.test" },
    });
    expect(urls).toEqual([
      "https://plane.example.com/api/v1/workspaces/acme/members/",
    ]);
    const missing = await lookup(planeKind, PERSON, () => Response.json([]), {
      config: plane,
      hosts: ["plane.example.com"],
    });
    expect(missing.outcome).toMatchObject({
      type: "ok",
      value: { result: null },
    });
    const nested = await lookup(
      planeKind,
      PERSON,
      () =>
        Response.json([
          {
            id: "membership",
            member: { id: PERSON, email: "ann@example.test" },
          },
        ]),
      { config: plane, hosts: ["plane.example.com"] },
    );
    expect(nested.outcome).toMatchObject({
      type: "ok",
      value: { result: "ann@example.test" },
    });
    const broken = await lookup(
      planeKind,
      PERSON,
      () => new Response("<html>busy</html>"),
      { config: plane, hosts: ["plane.example.com"] },
    );
    expect(broken.outcome).toMatchObject({ type: "error" });
  });
});
