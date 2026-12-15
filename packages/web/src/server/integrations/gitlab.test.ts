import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import { gitlabKind } from "@/server/integrations/gitlab";
import { parseInboundResult } from "@/server/integrations/inbound";
import { checkKinds } from "@/server/integrations/kinds";
import { callHandle, callTool } from "@/server/triggers/handlerSandbox";

const rawKey = Buffer.from("synthetic-signing-key-0123456789");
const secret = `whsec_${rawKey.toString("base64")}`;
const self = { id: 99, username: "orchestrator-bot" };
const project = { id: 42, path_with_namespace: "acme/widgets" };
const ann = { id: 7, username: "ann", name: "Ann" };
const time = "2026-01-01T09:00:00.000Z";
const now = String(Date.parse(time) / 1000);
const head = "a".repeat(40);

type Call = { url: string; method: string; body: unknown };

const urlOf = (input: string | URL | Request) =>
  typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

function fakeGitLab(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const raw = init?.body as Uint8Array | string | null | undefined;
    const call = {
      url: urlOf(input),
      method: init?.method ?? "GET",
      body:
        raw == null
          ? null
          : (JSON.parse(
              typeof raw === "string" ? raw : new TextDecoder().decode(raw),
            ) as unknown),
    };
    calls.push(call);
    return Promise.resolve(answer(call));
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

function sign(id: string, timestamp: string, body: Uint8Array, key = rawKey) {
  const mac = createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest("base64");
  return `v1,${mac}`;
}

function request(
  payload: unknown,
  options: { id?: string; timestamp?: string; signature?: string } = {},
) {
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const id = options.id ?? "msg_1";
  const timestamp = options.timestamp ?? now;
  return {
    type: "webhook" as const,
    time,
    request: {
      id: "r1",
      method: "POST",
      query: "",
      headers: [
        ["webhook-id", id],
        ["webhook-timestamp", timestamp],
        ["webhook-signature", options.signature ?? sign(id, timestamp, body)],
      ] as [string, string][],
      body,
    },
  };
}

async function handle(
  event: ReturnType<typeof request>,
  options: { state?: unknown; signingSecret?: string | null } = {},
) {
  const gitlab = fakeGitLab(() => Response.json(self));
  const signingSecret =
    options.signingSecret === undefined ? secret : options.signingSecret;
  const outcome = await callHandle(
    gitlabKind.handlers[0]?.source ?? "",
    event,
    {
      kind: "gitlab",
      credential: "gl-token",
      ...(signingSecret === null ? {} : { signingSecret }),
      state: options.state ?? null,
    },
    "handle(event, integration)",
    { allowedHosts: gitlabKind.allowedHosts, fetch: gitlab.fetch },
    parseInboundResult,
  );
  if (outcome.type === "error") throw new Error(outcome.message);
  return { ...outcome.value, calls: gitlab.calls };
}

const mrEvent = (action: string, extra: Record<string, unknown> = {}) => ({
  object_kind: "merge_request",
  user: ann,
  project,
  object_attributes: {
    iid: 4,
    action,
    title: "Fix",
    description: "Fixes it",
    url: "https://gitlab.com/acme/widgets/-/merge_requests/4",
  },
  ...extra,
});

describe("gitlabKind", () => {
  it("is a valid kind with project-scoped references", () => {
    expect(checkKinds([gitlabKind])).toHaveLength(1);
    const pattern = gitlabKind.objectRef?.pattern;
    expect(pattern?.test("42!4")).toBe(true);
    expect(pattern?.test("42")).toBe(true);
    expect(pattern?.test("42!0")).toBe(false);
    expect(pattern?.test("acme/widgets!4")).toBe(false);
    expect(gitlabKind.allowedHosts).toEqual(["gitlab.com"]);
  });

  it("refuses unsigned, forged and stale requests without calling GitLab", async () => {
    const payload = mrEvent("open");
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const stale = String(Number(now) - 301);
    for (const [event, signingSecret, status] of [
      [request(payload, { signature: "v1,AAAA" }), undefined, 401],
      [
        request(payload, {
          signature: sign("msg_1", now, body, Buffer.from("other-key")),
        }),
        undefined,
        401,
      ],
      [request(payload), null, 401],
      [
        request(payload, {
          timestamp: stale,
          signature: sign("msg_1", stale, body),
        }),
        undefined,
        401,
      ],
    ] as const) {
      const outcome = await handle(
        event,
        signingSecret === null ? { signingSecret: null } : {},
      );
      expect(outcome.events).toEqual([]);
      expect(outcome.response?.status).toBe(status);
      expect(outcome.calls).toEqual([]);
    }
  });

  it("refuses a timestamp from the future", async () => {
    const payload = mrEvent("open");
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const future = String(Number(now) + 301);
    const outcome = await handle(
      request(payload, {
        timestamp: future,
        signature: sign("msg_1", future, body),
      }),
    );
    expect(outcome.response?.status).toBe(401);
    expect(outcome.events).toEqual([]);
  });

  it("reads the account again when the token changes", async () => {
    const stale = { seen: [], self: { id: 1, username: "old-bot", key: "x" } };
    const outcome = await handle(
      request({ ...mrEvent("open"), user: { id: 99, username: "bot" } }),
      { state: stale },
    );
    expect(outcome.events).toEqual([]);
    expect(outcome.calls.map((call) => call.url)).toEqual([
      "https://gitlab.com/api/v4/user",
    ]);
    const cached = await handle(request(mrEvent("open"), { id: "msg_2" }), {
      state: outcome.state?.value,
    });
    expect(cached.calls).toEqual([]);
    expect(cached.events).toHaveLength(1);
  });

  it("accepts any of several signatures", async () => {
    const payload = mrEvent("open");
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const outcome = await handle(
      request(payload, {
        signature: `v1,AAAA ${sign("msg_1", now, body)}`,
      }),
    );
    expect(outcome.events).toHaveLength(1);
  });

  it("acknowledges a repeated delivery once and wakes nobody", async () => {
    const first = await handle(request(mrEvent("open")));
    expect(first.events).toHaveLength(1);
    const again = await handle(request(mrEvent("open")), {
      state: first.state?.value,
    });
    expect(again.events).toEqual([]);
    expect(again.response?.status).toBe(200);
    expect(again.state).toBeUndefined();
  });

  it("maps merge request lifecycle, approvals, reviews and notes", async () => {
    const reviewers = (before: string, after: string, reRequested = false) => ({
      changes: {
        reviewers: [
          [{ ...ann, state: before, re_requested: false }],
          [{ ...ann, state: after, re_requested: reRequested }],
        ],
      },
    });
    const cases: [unknown, Record<string, unknown> | undefined][] = [
      [
        mrEvent("open"),
        {
          objectRef: "42!4",
          kind: "merge request opened",
          text: "Fix\n\nFixes it\n\nhttps://gitlab.com/acme/widgets/-/merge_requests/4",
        },
      ],
      [mrEvent("reopen"), { kind: "merge request reopened" }],
      [mrEvent("close"), { kind: "merge request closed" }],
      [mrEvent("merge"), { kind: "merge request merged" }],
      [mrEvent("approval"), { kind: "review approved" }],
      [mrEvent("unapproval"), { kind: "review unapproved" }],
      [
        mrEvent("update", reviewers("review_started", "requested_changes")),
        { kind: "review changes requested" },
      ],
      [
        mrEvent("update", reviewers("unreviewed", "reviewed")),
        { kind: "review reviewed" },
      ],
      [mrEvent("update"), undefined],
      [mrEvent("update", reviewers("approved", "unreviewed", true)), undefined],
      [mrEvent("update", reviewers("review_started", "approved")), undefined],
      [mrEvent("approved"), undefined],
      [
        {
          object_kind: "note",
          user: ann,
          project,
          object_attributes: {
            noteable_type: "MergeRequest",
            note: "Looks off @Orchestrator-Bot",
            url: "https://gitlab.com/n/1",
            action: "create",
          },
          merge_request: { iid: 4 },
        },
        {
          kind: "comment",
          text: "Looks off @Orchestrator-Bot\n\nhttps://gitlab.com/n/1",
          mention: true,
        },
      ],
      [
        {
          object_kind: "note",
          user: ann,
          project,
          object_attributes: {
            noteable_type: "MergeRequest",
            type: "DiffNote",
            note: "Typo",
            url: "https://gitlab.com/n/2",
            position: { new_path: "src/a.ts", new_line: 3 },
          },
          merge_request: { iid: 4 },
        },
        {
          kind: "review comment",
          text: "src/a.ts:3\n\nTypo\n\nhttps://gitlab.com/n/2",
        },
      ],
      [
        {
          object_kind: "note",
          user: ann,
          project,
          object_attributes: { noteable_type: "Issue", note: "x" },
        },
        undefined,
      ],
    ];
    for (const [index, [payload, expected]] of cases.entries()) {
      const outcome = await handle(
        request(payload, { id: `msg_${String(index)}` }),
      );
      if (expected === undefined) {
        expect(outcome.events).toEqual([]);
        continue;
      }
      expect(outcome.events).toEqual([
        expect.objectContaining({
          externalUser: { id: "7", handle: "ann", displayName: "Ann" },
          objectRef: "42!4",
          parentRef: "42",
          ...expected,
        }),
      ]);
    }
  });

  it("routes equal IIDs in different projects to different references", async () => {
    const a = await handle(request(mrEvent("open"), { id: "a" }));
    const b = await handle(
      request(mrEvent("open", { project: { id: 43 } }), { id: "b" }),
    );
    expect(a.events[0]?.objectRef).toBe("42!4");
    expect(b.events[0]?.objectRef).toBe("43!4");
  });

  it("drops events from the connection's own account", async () => {
    const outcome = await handle(
      request({
        ...mrEvent("open"),
        user: { id: 99, username: "orchestrator-bot" },
      }),
    );
    expect(outcome.events).toEqual([]);
    expect(outcome.state?.value).toMatchObject({ self, seen: ["msg_1"] });
  });

  describe("tools", () => {
    const tool = (name: string) =>
      gitlabKind.tools.find((item) => item.name === name)?.source ?? "";
    const sender = { name: "Reviewer" };
    const diff = [
      "@@ -1,3 +1,4 @@",
      " keep",
      "-gone",
      "+added",
      "+more",
      " tail",
    ].join("\n");

    function mergeRequestApi(
      options: { reviewerState?: string; approve?: number } = {},
    ) {
      let drafts = 0;
      return fakeGitLab((call) => {
        const path = new URL(call.url).pathname.replace("/api/v4", "");
        if (path === "/projects/acme%2Fwidgets")
          return Response.json({ id: 42 });
        if (path === "/projects/42/merge_requests/4" && call.method === "GET")
          return Response.json({
            sha: head,
            web_url: "https://gitlab.com/acme/widgets/-/merge_requests/4",
            diff_refs: {
              base_sha: "b".repeat(40),
              start_sha: "c".repeat(40),
              head_sha: head,
            },
          });
        if (path.endsWith("/diffs"))
          return Response.json([
            { old_path: "src/a.ts", new_path: "src/a.ts", diff },
          ]);
        if (path.endsWith("/draft_notes") && call.method === "POST")
          return Response.json({ id: 500 + ++drafts });
        if (path.endsWith("/bulk_publish"))
          return new Response(null, { status: 204 });
        if (path.endsWith("/approve"))
          return options.approve === undefined
            ? Response.json({})
            : Response.json(
                { message: "SHA does not match" },
                { status: options.approve },
              );
        if (path === "/user") return Response.json(self);
        if (path.endsWith("/reviewers"))
          return Response.json([
            { user: { id: 99 }, state: options.reviewerState ?? "reviewed" },
          ]);
        return Response.json(
          { message: "unexpected " + path },
          { status: 500 },
        );
      });
    }

    async function review(
      args: Record<string, unknown>,
      api = mergeRequestApi(),
    ) {
      const outcome = await callTool(
        tool("review"),
        {
          project: "acme/widgets",
          iid: 4,
          sha: head,
          body: "Summary",
          ...args,
        },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: gitlabKind.allowedHosts, fetch: api.fetch },
      );
      return { outcome, calls: api.calls };
    }

    const writes = (calls: Call[]) =>
      calls.filter((call) => call.method !== "GET");

    it("posts nothing when the head moved or a line is outside the diff", async () => {
      for (const args of [
        { event: "APPROVE", sha: "d".repeat(40) },
        {
          event: "COMMENT",
          comments: [{ path: "src/a.ts", line: 9, body: "x" }],
        },
        {
          event: "COMMENT",
          comments: [{ path: "src/b.ts", line: 1, body: "x" }],
        },
      ]) {
        const { outcome, calls } = await review(args);
        expect(outcome.type).toBe("error");
        expect(writes(calls)).toEqual([]);
      }
    });

    it("publishes only its own drafts, then approves pinned to the head", async () => {
      const { outcome, calls } = await review({
        event: "APPROVE",
        comments: [
          { path: "src/a.ts", line: 2, body: "New line" },
          { path: "src/a.ts", line: 1, body: "Context line" },
        ],
      });
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: {
            objectRef: "42!4",
            posted: [
              "line comment src/a.ts:2",
              "line comment src/a.ts:1",
              "summary note",
              "approval",
            ],
          },
        },
      });
      const posts = writes(calls);
      expect(
        posts.map((call) => new URL(call.url).pathname.split("/").pop()),
      ).toEqual(["draft_notes", "draft_notes", "bulk_publish", "approve"]);
      expect(posts[0]?.body).toMatchObject({
        note: "[Reviewer] New line",
        position: { new_line: 2, new_path: "src/a.ts", head_sha: head },
      });
      expect(posts[0]?.body).not.toHaveProperty("position.old_line");
      expect(posts[1]?.body).toMatchObject({
        position: { new_line: 1, old_line: 1 },
      });
      expect(posts[2]?.body).toHaveProperty("ids", [501, 502]);
      expect(posts[2]?.body).toMatchObject({ note: "[Reviewer] Summary" });
      expect(posts[2]?.body).not.toHaveProperty("reviewer_state");
      expect(posts[3]?.body).toEqual({ sha: head });
    });

    it("reports a downgraded change request as not requested", async () => {
      const { outcome, calls } = await review({ event: "REQUEST_CHANGES" });
      expect(writes(calls)[0]?.body).toMatchObject({
        ids: [],
        reviewer_state: "requested_changes",
      });
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: {
            reviewerState: "reviewed",
            note: "GitLab did not record a change request for this account; changes were not requested.",
          },
        },
      });
      const recorded = await review(
        { event: "REQUEST_CHANGES" },
        mergeRequestApi({ reviewerState: "requested_changes" }),
      );
      expect(recorded.outcome).toMatchObject({
        type: "ok",
        value: { result: { reviewerState: "requested_changes" } },
      });
      expect(recorded.outcome).not.toHaveProperty("value.result.note");
    });

    it("lists what was posted when approval fails afterwards", async () => {
      const { outcome } = await review(
        { event: "APPROVE" },
        mergeRequestApi({ approve: 409 }),
      );
      expect(outcome.type).toBe("error");
      expect(outcome.type === "error" ? outcome.message : "").toContain(
        "Already done and not rolled back: summary note.",
      );
    });

    it("lists posted drafts when publishing fails", async () => {
      const api = mergeRequestApi();
      const failing = fakeGitLab((call) =>
        call.url.endsWith("/bulk_publish")
          ? Response.json({ message: "boom" }, { status: 500 })
          : (api.fetch(call.url, {
              method: call.method,
              ...(call.body === null
                ? {}
                : { body: JSON.stringify(call.body) }),
            }) as unknown as Response),
      );
      const { outcome } = await review(
        {
          event: "COMMENT",
          comments: [{ path: "src/a.ts", line: 2, body: "x" }],
        },
        failing,
      );
      expect(outcome.type === "error" ? outcome.message : "").toContain(
        "Already done and not rolled back: draft line comment src/a.ts:2.",
      );
    });

    it("pages discussions and marks a cut list", async () => {
      const api = fakeGitLab((call) => {
        const url = new URL(call.url);
        if (url.pathname.endsWith("/discussions"))
          return Response.json(
            [
              {
                id: `d${url.searchParams.get("page") ?? ""}`,
                notes: [{ body: "n" }],
              },
            ],
            { headers: { "x-next-page": "more" } },
          );
        return Response.json([]);
      });
      const outcome = await callTool(
        tool("get_merge_request"),
        { project: "42", iid: 4 },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: gitlabKind.allowedHosts, fetch: api.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: { discussionsTruncated: true } },
      });
      const result = outcome.type === "ok" ? outcome.value.result : undefined;
      expect(result).toHaveProperty("discussions.length", 10);
    });

    it("creates a merge request and owns it by project ID and IID", async () => {
      const api = fakeGitLab((call) =>
        call.url.endsWith("/projects/acme%2Fwidgets")
          ? Response.json({ id: 42 })
          : Response.json({
              project_id: 42,
              iid: 9,
              web_url: "https://gitlab.com/m/9",
            }),
      );
      const outcome = await callTool(
        tool("create_merge_request"),
        {
          project: "acme/widgets",
          source_branch: "feat",
          target_branch: "main",
          title: "Add",
          description: "Body",
          draft: true,
        },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: gitlabKind.allowedHosts, fetch: api.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: { objectRef: "42!9" }, owned: ["42!9"] },
      });
      expect(api.calls[1]?.body).toMatchObject({ title: "Draft: Add" });
    });

    it("comments and replies with the agent's name", async () => {
      const api = fakeGitLab(() => Response.json({ id: 3 }));
      const outcome = await callTool(
        tool("comment"),
        { project: "42", iid: 4, body: "On it", discussion_id: "abc123" },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: gitlabKind.allowedHosts, fetch: api.fetch },
      );
      expect(outcome).toMatchObject({ type: "ok", value: { owned: [] } });
      expect(api.calls).toEqual([
        {
          url: "https://gitlab.com/api/v4/projects/42/merge_requests/4/discussions/abc123/notes",
          method: "POST",
          body: { body: "[Reviewer] On it" },
        },
      ]);
    });
  });
});
