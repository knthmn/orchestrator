import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import { githubKind } from "@/server/integrations/github";
import { parseInboundResult } from "@/server/integrations/inbound";
import { checkKinds } from "@/server/integrations/kinds";
import { callHandle, callTool } from "@/server/triggers/handlerSandbox";

const secret = "webhook-secret";
const self = { id: 99, login: "orchestrator-bot" };
const repository = { full_name: "Acme/Widgets" };
const ann = { id: 7, login: "ann" };

const urlOf = (input: string | URL | Request) =>
  typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

type Call = { url: string; method: string; headers: Headers; body: unknown };

function fakeGitHub(
  answer: (call: Call) => Response = () => Response.json(self),
) {
  const calls: Call[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const raw = init?.body as Uint8Array | null | undefined;
    const call = {
      url: urlOf(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body:
        raw == null
          ? null
          : (JSON.parse(new TextDecoder().decode(raw)) as unknown),
    };
    calls.push(call);
    return Promise.resolve(answer(call));
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

function request(name: string, payload: unknown, signature?: string) {
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const mac = createHmac("sha256", secret).update(body).digest("hex");
  return {
    type: "webhook" as const,
    time: "2026-01-01T09:00:00.000Z",
    request: {
      id: "r1",
      method: "POST",
      query: "",
      headers: [
        ["x-github-event", name],
        ["x-hub-signature-256", signature ?? `sha256=${mac}`],
      ] as [string, string][],
      body,
    },
  };
}

async function handle(
  event: ReturnType<typeof request>,
  options: {
    state?: unknown;
    signingSecret?: string | null;
    github?: ReturnType<typeof fakeGitHub>;
    account?: { id: number; login: string };
  } = {},
) {
  const github = options.github ?? fakeGitHub();
  const signingSecret =
    options.signingSecret === undefined ? secret : options.signingSecret;
  const outcome = await callHandle(
    githubKind.handlers[0]?.source ?? "",
    event,
    {
      kind: "github",
      credential: "gh-token",
      ...(options.account === undefined ? {} : { account: options.account }),
      ...(signingSecret === null ? {} : { signingSecret }),
      state: options.state ?? null,
    },
    "handle(event, integration)",
    { allowedHosts: githubKind.allowedHosts, fetch: github.fetch },
    parseInboundResult,
  );
  if (outcome.type === "error") throw new Error(outcome.message);
  return { ...outcome.value, calls: github.calls };
}

describe("githubKind", () => {
  it("is a valid kind", () => {
    expect(checkKinds([githubKind])).toHaveLength(1);
    const pattern = githubKind.objectRef?.pattern;
    expect(pattern?.test("acme/web.app#12")).toBe(true);
    expect(pattern?.test("acme/web.app")).toBe(true);
    expect(pattern?.test("acme/web#0")).toBe(false);
    expect(pattern?.test("acme")).toBe(false);
    expect(pattern?.test("Acme/Web#12")).toBe(false);
    expect(pattern?.test("https://github.com/acme/web/pull/12")).toBe(false);
    expect(githubKind.credential.minted).toBe("github_app");
    expect(() =>
      checkKinds([
        {
          ...githubKind,
          credential: { description: "", minted: "nope" },
        },
      ]),
    ).toThrow("unknown minted credential type nope");
  });

  it("refuses requests without a valid signature", async () => {
    const payload = {
      action: "opened",
      repository,
      sender: ann,
      issue: { number: 1, title: "t" },
    };
    const forged = createHmac("sha256", "another secret")
      .update(new TextEncoder().encode(JSON.stringify(payload)))
      .digest("hex");
    for (const outcome of [
      await handle(request("issues", payload, "sha256=00")),
      await handle(request("issues", payload, `sha256=${forged}`)),
      await handle(request("issues", payload), { signingSecret: null }),
    ]) {
      expect(outcome.events).toEqual([]);
      expect(outcome.response?.status).toBe(401);
      expect(outcome.calls).toEqual([]);
    }
  });

  it("answers ping and ignores other events", async () => {
    const ping = await handle(request("ping", { zen: "hi" }));
    expect(ping.events).toEqual([]);
    expect(ping.response?.status).toBe(200);
    const push = await handle(request("push", { repository, sender: ann }));
    expect(push.events).toEqual([]);
    expect(push.response?.status).toBe(200);
    const edited = await handle(
      request("issues", {
        action: "edited",
        repository,
        sender: ann,
        issue: { number: 1 },
      }),
    );
    expect(edited.events).toEqual([]);
  });

  it("maps issues, comments, pull requests and reviews", async () => {
    const issue = {
      number: 5,
      title: "Broken",
      body: "It fails",
      html_url: "https://github.com/i/5",
    };
    const pr = {
      number: 6,
      title: "Fix",
      body: "Fixes it",
      html_url: "https://github.com/p/6",
      merged: false,
    };
    const cases: [string, unknown, Record<string, unknown>][] = [
      [
        "issues",
        { action: "opened", issue },
        {
          objectRef: "acme/widgets#5",
          kind: "issue opened",
          text: "Broken\n\nIt fails\n\nhttps://github.com/i/5",
        },
      ],
      [
        "issues",
        { action: "closed", issue },
        {
          objectRef: "acme/widgets#5",
          kind: "issue closed",
          text: "closed: Broken\n\nhttps://github.com/i/5",
        },
      ],
      [
        "issue_comment",
        {
          action: "created",
          issue,
          comment: { body: "Me too", html_url: "https://github.com/c/1" },
        },
        {
          objectRef: "acme/widgets#5",
          kind: "comment",
          text: "Me too\n\nhttps://github.com/c/1",
        },
      ],
      [
        "pull_request",
        { action: "opened", pull_request: pr },
        {
          objectRef: "acme/widgets#6",
          kind: "pull request opened",
          text: "Fix\n\nFixes it\n\nhttps://github.com/p/6",
        },
      ],
      [
        "pull_request",
        { action: "closed", pull_request: { ...pr, merged: true } },
        {
          objectRef: "acme/widgets#6",
          kind: "pull request merged",
          text: "merged: Fix\n\nhttps://github.com/p/6",
        },
      ],
      [
        "pull_request",
        { action: "closed", pull_request: pr },
        { objectRef: "acme/widgets#6", kind: "pull request closed" },
      ],
      [
        "pull_request_review",
        {
          action: "submitted",
          pull_request: pr,
          review: {
            state: "changes_requested",
            body: "Add a test",
            html_url: "https://github.com/r/1",
          },
        },
        {
          objectRef: "acme/widgets#6",
          kind: "review changes requested",
          text: "changes requested\n\nAdd a test\n\nhttps://github.com/r/1",
        },
      ],
      [
        "pull_request_review_comment",
        {
          action: "created",
          pull_request: pr,
          comment: {
            path: "src/a.ts",
            line: 12,
            body: "Rename this",
            html_url: "https://github.com/rc/1",
          },
        },
        {
          objectRef: "acme/widgets#6",
          kind: "review comment",
          text: "src/a.ts:12\n\nRename this\n\nhttps://github.com/rc/1",
        },
      ],
    ];
    for (const [name, payload, expected] of cases) {
      const outcome = await handle(
        request(name, { ...(payload as object), repository, sender: ann }),
        { state: { self } },
      );
      expect(outcome.events, name).toEqual([
        expect.objectContaining({
          externalUser: { id: "7", handle: "ann" },
          parentRef: "acme/widgets",
          ...expected,
        }),
      ]);
      expect(outcome.events[0]?.mention).toBeUndefined();
    }
    const quiet = await handle(
      request("pull_request_review", {
        action: "submitted",
        repository,
        sender: ann,
        pull_request: pr,
        review: { state: "commented", body: null },
      }),
      { state: { self } },
    );
    expect(quiet.events).toEqual([]);
  });

  it("reads its own account once, drops its own events and detects mentions", async () => {
    const issue = {
      number: 5,
      title: "Broken",
      body: "Hey @Orchestrator-Bot, look",
      html_url: "u",
    };
    const first = await handle(
      request("issues", { action: "opened", repository, sender: ann, issue }),
    );
    expect(
      first.calls.map((call) => [call.url, call.headers.get("authorization")]),
    ).toEqual([["https://api.github.com/user", "Bearer gh-token"]]);
    expect(first.state).toEqual({ value: { self } });
    expect(first.events[0]?.mention).toBe(true);

    const own = await handle(
      request("issue_comment", {
        action: "created",
        repository,
        sender: self,
        issue,
        comment: { body: "[Dev] done", html_url: "u" },
      }),
      { state: { self } },
    );
    expect(own.calls).toEqual([]);
    expect(own.events).toEqual([]);

    const notMention = await handle(
      request("issues", {
        action: "opened",
        repository,
        sender: ann,
        issue: {
          ...issue,
          body: "mail orchestrator-bot@example.com or @orchestrator-bot-2",
        },
      }),
      { state: { self } },
    );
    expect(notMention.events[0]?.mention).toBeUndefined();
  });

  it("uses the app's bot account and returns the installation as routing key", async () => {
    const bot = { id: 4242, login: "my-app[bot]" };
    const installation = { id: 456 };
    const issue = {
      number: 5,
      title: "Broken",
      body: "Hey @my-app, look",
      html_url: "u",
    };
    const opened = await handle(
      request("issues", {
        action: "opened",
        repository,
        installation,
        sender: ann,
        issue,
      }),
      { account: bot },
    );
    expect(opened.calls).toEqual([]);
    expect(opened.routingKey).toBe("456");
    expect(opened.state).toBeUndefined();
    expect(opened.events[0]?.mention).toBe(true);

    const own = await handle(
      request("issue_comment", {
        action: "created",
        repository,
        installation,
        sender: bot,
        issue,
        comment: { body: "[Dev] done", html_url: "u" },
      }),
      { account: bot },
    );
    expect(own.events).toEqual([]);

    const tokenRun = await handle(
      request("issues", { action: "opened", repository, sender: ann, issue }),
      { state: { self } },
    );
    expect(tokenRun.routingKey).toBeUndefined();
  });

  describe("tools", () => {
    const tool = (name: string) =>
      githubKind.tools.find((item) => item.name === name)?.source ?? "";
    const sender = { name: "Dev" };

    async function call(
      name: string,
      args: unknown,
      answer: (call: Call) => Response,
    ) {
      const github = fakeGitHub(answer);
      const outcome = await callTool(
        tool(name),
        args,
        { credential: "gh-token", config: {}, sender },
        { allowedHosts: githubKind.allowedHosts, fetch: github.fetch },
      );
      return { outcome, calls: github.calls };
    }

    it("comments with the agent's name and owns nothing", async () => {
      const { outcome, calls } = await call(
        "comment",
        { repo: "Acme/Widgets", number: 5, body: "On it" },
        () => Response.json({ id: 1, html_url: "https://github.com/c/1" }),
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: {
            objectRef: "acme/widgets#5",
            id: 1,
            url: "https://github.com/c/1",
          },
          owned: [],
        },
      });
      expect(calls[0]).toMatchObject({
        url: "https://api.github.com/repos/Acme/Widgets/issues/5/comments",
        method: "POST",
        body: { body: "[Dev] On it" },
      });
      expect(calls[0]?.headers.get("authorization")).toBe("Bearer gh-token");
    });

    it("reviews with the agent's name on the review and each line comment", async () => {
      const { outcome, calls } = await call(
        "review",
        {
          repo: "acme/widgets",
          number: 6,
          event: "REQUEST_CHANGES",
          body: "Needs a test",
          comments: [{ path: "a.ts", line: 3, body: "Why?" }],
        },
        () =>
          Response.json({ id: 2, state: "CHANGES_REQUESTED", html_url: "u" }),
      );
      expect(outcome).toMatchObject({ type: "ok", value: { owned: [] } });
      expect(calls[0]).toMatchObject({
        url: "https://api.github.com/repos/acme/widgets/pulls/6/reviews",
        body: {
          event: "REQUEST_CHANGES",
          body: "[Dev] Needs a test",
          comments: [
            { path: "a.ts", line: 3, side: "RIGHT", body: "[Dev] Why?" },
          ],
        },
      });
    });

    it("opens a pull request with a clean body and owns it", async () => {
      const { outcome, calls } = await call(
        "create_pull_request",
        {
          repo: "acme/widgets",
          head: "fix",
          base: "main",
          title: "Fix",
          body: "Fixes it",
        },
        () =>
          Response.json(
            { number: 6, html_url: "u", base: { repo: repository } },
            { status: 201 },
          ),
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: { objectRef: "acme/widgets#6", number: 6 },
          owned: ["acme/widgets#6"],
        },
      });
      expect(calls[0]?.body).toEqual({
        head: "fix",
        base: "main",
        title: "Fix",
        body: "Fixes it",
        draft: false,
      });
    });

    it("returns GitHub errors", async () => {
      const { outcome } = await call(
        "comment",
        { repo: "acme/widgets", number: 5, body: "x" },
        () => Response.json({ message: "Not Found" }, { status: 404 }),
      );
      expect(outcome).toMatchObject({
        type: "error",
        message: expect.stringContaining(
          "GitHub answered 404: Not Found",
        ) as unknown,
      });
    });
  });
});
