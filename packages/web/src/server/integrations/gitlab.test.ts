import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import type { InboundDetails } from "@/definitions/integrationEvent.defn";
import { parseCiRefresh } from "@/server/integrations/ci";
import { connectionHosts } from "@/server/integrations/config";
import { gitlabKind } from "@/server/integrations/gitlab";
import {
  parseInboundResult,
  readInboundRecord,
} from "@/server/integrations/inbound";
import { checkKinds } from "@/server/integrations/kinds";
import {
  callCiRefresh,
  callConfig,
  callHandle,
  callLookup,
  callTool,
} from "@/server/triggers/handlerSandbox";

const rawKey = Buffer.from("synthetic-signing-key-0123456789");
const secret = `whsec_${rawKey.toString("base64")}`;
const self = { id: 99, username: "orchestrator-bot" };
const project = { id: 42, path_with_namespace: "acme/widgets" };
const ann = { id: 7, username: "ann", name: "Ann" };
const time = "2026-01-01T09:00:00.000Z";
const now = String(Date.parse(time) / 1000);
const head = "a".repeat(40);
const selfHosted = { instance: [{ url: "https://gitlab.example.com" }] };
const hostsOf = (
  config: Record<string, Record<string, string>[]> = { instance: [] },
) => connectionHosts(gitlabKind, config);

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
  options: {
    state?: unknown;
    signingSecret?: string | null;
    answer?: (call: Call) => Response;
    config?: Record<string, Record<string, string>[]>;
  } = {},
) {
  const gitlab = fakeGitLab(options.answer ?? (() => Response.json(self)));
  const config = options.config ?? { instance: [] };
  const signingSecret =
    options.signingSecret === undefined ? secret : options.signingSecret;
  const recorded: InboundDetails = {};
  const outcome = await callHandle(
    gitlabKind.handlers[0]?.source ?? "",
    event,
    {
      kind: "gitlab",
      credential: "gl-token",
      config,
      ...(signingSecret === null ? {} : { signingSecret }),
      state: options.state ?? null,
    },
    "handle(event, integration)",
    {
      allowedHosts: hostsOf(config),
      fetch: gitlab.fetch,
      onRecord: (details) =>
        Object.assign(
          recorded,
          readInboundRecord(details, (text) => text),
        ),
    },
    parseInboundResult,
  );
  if (outcome.type === "error") throw new Error(outcome.message);
  return { ...outcome.value, recorded, calls: gitlab.calls };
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
    expect(gitlabKind.allowedHosts).toEqual([]);
    expect(hostsOf()).toEqual(["gitlab.com"]);
    expect(hostsOf(selfHosted)).toEqual(["gitlab.example.com"]);
  });

  it("refuses unsigned, forged and stale requests without calling GitLab", async () => {
    const payload = mrEvent("open");
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const stale = String(Number(now) - 301);
    const reasons: unknown[] = [];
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
      reasons.push(outcome.recorded);
    }
    expect(reasons).toEqual([
      { reason: "invalid signature" },
      { reason: "invalid signature" },
      { reason: "no signing secret" },
      { reason: "stale signature" },
    ]);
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
    expect(again.recorded.reason).toBe("repeated");
    expect(again.recorded.objectRef).toBe(first.events[0]?.objectRef);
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

  it("checks a human note against the configured GitLab host before trusting its body", async () => {
    const note = {
      id: 22,
      noteable_id: 99,
      noteable_iid: 4,
      project_id: 42,
      noteable_type: "MergeRequest",
      system: false,
      action: "create",
      author_id: ann.id,
      note: "Fix the query",
      created_at: time,
      updated_at: time,
      type: "DiffNote",
      position: { new_path: "file.ts", new_line: 19 },
    };
    const event = (
      await handle(
        request({
          object_kind: "note",
          user: ann,
          project,
          object_attributes: note,
          merge_request: { iid: 4, id: 99, target_project_id: 42 },
        }),
        { config: selfHosted },
      )
    ).events[0];
    expect(event?.commentId).toBe("gitlab.example.com/22");
    expect(event?.comment).toMatchObject({
      body: "Fix the query",
      context: "file.ts:19",
    });
    for (const [bot, projectId] of [
      [true, 42],
      [false, 42],
      [false, 43],
    ] as const) {
      const gitlab = fakeGitLab(({ url }) =>
        url.endsWith("/users/7")
          ? Response.json({ ...ann, bot })
          : Response.json({
              ...note,
              project_id: projectId,
              author: ann,
              body: note.note,
            }),
      );
      const outcome = await callLookup(
        gitlabKind.commentSource ?? "",
        event,
        { credential: "token", config: selfHosted },
        { allowedHosts: hostsOf(selfHosted), fetch: gitlab.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: !bot && projectId === 42 },
      });
      expect(gitlab.calls[0]?.url).toBe(
        "https://gitlab.example.com/api/v4/projects/42/merge_requests/4/notes/22",
      );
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
    expect(outcome.recorded.reason).toBe("own action");
  });

  describe("CI signals", () => {
    const pipelineEvent = (extra: Record<string, unknown> = {}) => ({
      object_kind: "pipeline",
      user: ann,
      project,
      object_attributes: {
        id: 500,
        sha: head,
        ref: "main",
        status: "success",
        source: "push",
      },
      ...extra,
    });

    it("signals the merge request of a merge request pipeline", async () => {
      const outcome = await handle(
        request(
          pipelineEvent({
            merge_request: { iid: 4, target_project_id: 42 },
          }),
        ),
      );
      expect(outcome.events).toEqual([]);
      expect(outcome.ci).toEqual([{ objectRef: "42!4" }]);
      expect(outcome.recorded.reason).toBe("ci status");
    });

    it("signals the merge request of a child pipeline by its ref", async () => {
      const outcome = await handle(
        request(
          pipelineEvent({
            object_attributes: {
              id: 501,
              sha: head,
              ref: "refs/merge-requests/4/head",
              status: "failed",
              source: "parent_pipeline",
            },
          }),
        ),
      );
      expect(outcome.ci).toEqual([{ objectRef: "42!4" }]);
    });

    it("finds open merge requests of a branch pipeline by its commit", async () => {
      const outcome = await handle(request(pipelineEvent()), {
        answer: (call) =>
          call.url.includes("/repository/commits/")
            ? Response.json([
                { project_id: 42, iid: 4, state: "opened", sha: head },
                {
                  project_id: 42,
                  iid: 5,
                  state: "opened",
                  sha: "f".repeat(40),
                },
              ])
            : Response.json(self),
      });
      expect(outcome.ci).toEqual([{ objectRef: "42!4", sha: head }]);
      expect(outcome.calls[0]?.url).toBe(
        `https://gitlab.com/api/v4/projects/42/repository/commits/${head}/merge_requests?state=opened&per_page=100`,
      );
    });

    it("looks a commit up only on the connection's own instance", async () => {
      const outcome = await handle(request(pipelineEvent()), {
        config: selfHosted,
        answer: () =>
          Response.json([
            { project_id: 42, iid: 4, state: "opened", sha: head },
          ]),
      });
      expect(outcome.ci).toEqual([{ objectRef: "42!4", sha: head }]);
      expect(outcome.calls.map((call) => new URL(call.url).origin)).toEqual([
        "https://gitlab.example.com",
      ]);
    });

    it("signals nothing when the commit lookup fails", async () => {
      const outcome = await handle(request(pipelineEvent()), {
        answer: () => Response.json({ message: "403" }, { status: 403 }),
      });
      expect(outcome.ci).toEqual([]);
    });

    it("signals a new head on a merge request update", async () => {
      const pushed = await handle(
        request(
          mrEvent("update", {
            object_attributes: {
              iid: 4,
              action: "update",
              oldrev: "e".repeat(40),
              last_commit: { id: head },
            },
          }),
        ),
      );
      expect(pushed.events).toEqual([]);
      expect(pushed.ci).toEqual([{ objectRef: "42!4", sha: head }]);
      const retitled = await handle(
        request(
          mrEvent("update", {
            object_attributes: { iid: 4, action: "update", title: "New" },
          }),
          { id: "msg_2" },
        ),
      );
      expect(retitled.ci).toEqual([]);
    });

    it("signals CI for the bot's own pushes but not for forged requests", async () => {
      const own = await handle(
        request(
          pipelineEvent({
            user: self,
            merge_request: { iid: 4, target_project_id: 42 },
          }),
        ),
      );
      expect(own.ci).toEqual([{ objectRef: "42!4" }]);
      const forged = await handle(
        request(pipelineEvent({ merge_request: { iid: 4 } }), {
          signature: "v1,AAAA",
        }),
      );
      expect(forged.ci).toEqual([]);
    });
  });

  describe("CI refresh", () => {
    const source = gitlabKind.ci?.source ?? "";
    const base = "https://gitlab.com/acme/widgets/-";
    const pipe = (id: number, status = "success", projectId = 42) => ({
      id,
      project_id: projectId,
      sha: head,
      ref: "refs/merge-requests/4/head",
      status,
      web_url: `${base}/pipelines/${String(id)}`,
    });
    const jobOf = (
      id: number,
      name: string,
      status: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      name,
      status,
      web_url: `${base}/jobs/${String(id)}`,
      ...extra,
    });

    function ciApi(
      options: {
        mr?: Record<string, unknown>;
        mrStatus?: number;
        jobs?: Record<string, unknown[]>;
        bridges?: Record<string, unknown[]>;
        pipelines?: unknown[];
        commits?: Record<string, unknown>;
        denied?: string[];
      } = {},
    ) {
      return fakeGitLab((call) => {
        const path = new URL(call.url).pathname.replace("/api/v4", "");
        if ((options.denied ?? []).some((part) => path.includes(part)))
          return Response.json({ message: "403 Forbidden" }, { status: 403 });
        if (path === "/projects/42/merge_requests/4")
          return options.mrStatus === undefined
            ? Response.json({
                iid: 4,
                project_id: 42,
                source_project_id: 42,
                target_project_id: 42,
                state: "opened",
                sha: head,
                web_url: `${base}/merge_requests/4`,
                head_pipeline: pipe(500),
                ...options.mr,
              })
            : Response.json({ message: "404" }, { status: options.mrStatus });
        if (path.endsWith("/merge_requests/4/pipelines"))
          return Response.json(options.pipelines ?? []);
        const commit = /\/repository\/commits\/([0-9a-f]+)$/.exec(path);
        if (commit)
          return Response.json(
            options.commits?.[commit[1] ?? ""] ?? { parent_ids: [] },
          );
        const jobs = /\/pipelines\/(\d+)\/jobs$/.exec(path);
        if (jobs) return Response.json(options.jobs?.[jobs[1] ?? ""] ?? []);
        const bridges = /\/pipelines\/(\d+)\/bridges$/.exec(path);
        if (bridges)
          return Response.json(options.bridges?.[bridges[1] ?? ""] ?? []);
        return Response.json({ message: "unexpected" }, { status: 500 });
      });
    }

    async function refresh(
      api: ReturnType<typeof ciApi>,
      sha: string | null = head,
      config?: typeof selfHosted,
    ) {
      const outcome = await callCiRefresh(
        source,
        { objectRef: "42!4", sha },
        { credential: "gl-token", config: config ?? {} },
        { allowedHosts: hostsOf(config), fetch: api.fetch },
        parseCiRefresh,
      );
      if (outcome.type === "error") throw new Error(outcome.message);
      return outcome.value;
    }

    it("reads CI only from the connection's own instance", async () => {
      const api = ciApi({ jobs: { "500": [jobOf(1, "lint", "success")] } });
      const value = await refresh(api, head, selfHosted);
      expect(value.runs).toHaveLength(1);
      expect(
        new Set(api.calls.map((call) => new URL(call.url).origin)),
      ).toEqual(new Set(["https://gitlab.example.com"]));
    });

    it("tracks only merge request references", () => {
      expect(gitlabKind.ci?.objectRef?.test("42!4")).toBe(true);
      expect(gitlabKind.ci?.objectRef?.test("42")).toBe(false);
    });

    it("flattens parent and child pipeline jobs with retry attempts", async () => {
      const value = await refresh(
        ciApi({
          jobs: {
            "500": [
              jobOf(1, "lint", "failed"),
              jobOf(2, "lint", "success"),
              jobOf(3, "deploy", "manual"),
              jobOf(4, "flaky", "failed", { allow_failure: true }),
            ],
            "510": [jobOf(11, "unit", "failed")],
          },
          bridges: {
            "500": [
              {
                name: "child",
                status: "success",
                downstream_pipeline: pipe(510, "failed"),
              },
            ],
          },
        }),
      );
      expect(value).toMatchObject({
        state: "open",
        head,
        verified: true,
        url: `${base}/merge_requests/4`,
      });
      expect(value.unavailable).toBeUndefined();
      expect(value.runs).toEqual([
        {
          id: "500:lint",
          name: "lint",
          attempt: 2,
          status: "success",
          url: `${base}/jobs/2`,
        },
        {
          id: "500:deploy",
          name: "deploy",
          attempt: 1,
          status: "manual",
          url: `${base}/jobs/3`,
        },
        {
          id: "500:flaky",
          name: "flaky (allowed to fail)",
          attempt: 1,
          status: "success",
          url: `${base}/jobs/4`,
        },
        {
          id: "510:unit",
          name: "child / unit",
          attempt: 1,
          status: "failure",
          url: `${base}/jobs/11`,
        },
      ]);
    });

    it("reports running jobs as pending and an unreadable trigger as unknown", async () => {
      const value = await refresh(
        ciApi({
          jobs: { "500": [jobOf(1, "test", "running")] },
          bridges: {
            "500": [
              { name: "hidden", status: "success", downstream_pipeline: null },
            ],
          },
        }),
      );
      expect(value.runs.map((run) => [run.id, run.status])).toEqual([
        ["500:test", "pending"],
        ["500:hidden", "unknown"],
      ]);
    });

    it("never reports denied jobs or child pipelines as passed", async () => {
      const value = await refresh(ciApi({ denied: ["/jobs", "/bridges"] }));
      expect(value.runs).toEqual([]);
      expect(value.unavailable).toEqual([
        "Jobs of pipeline 500: GitLab answered 403: 403 Forbidden",
        "Downstream pipelines of pipeline 500: GitLab answered 403: 403 Forbidden",
      ]);
    });

    it("marks deeper nesting as unavailable", async () => {
      const value = await refresh(
        ciApi({
          jobs: {
            "500": [jobOf(1, "a", "success")],
            "510": [jobOf(2, "b", "success")],
          },
          bridges: {
            "500": [
              { name: "c1", status: "success", downstream_pipeline: pipe(510) },
            ],
            "510": [
              { name: "c2", status: "success", downstream_pipeline: pipe(520) },
            ],
          },
        }),
      );
      expect(value.unavailable).toEqual([
        "Pipeline 520 is nested more than 2 levels deep and was not read.",
      ]);
    });

    it("finds the pipeline when GitLab has no head pipeline yet", async () => {
      const none = await refresh(
        ciApi({ mr: { head_pipeline: null }, pipelines: [] }),
      );
      expect(none).toMatchObject({ state: "open", head, runs: [] });
      const listed = await refresh(
        ciApi({
          mr: { head_pipeline: null },
          pipelines: [
            pipe(499),
            { ...pipe(498), sha: "e".repeat(40), ref: "main" },
          ],
          jobs: { "499": [jobOf(1, "build", "success")] },
        }),
      );
      expect(listed.runs.map((run) => run.id)).toEqual(["499:build"]);
    });

    it("ignores a head pipeline of an older commit", async () => {
      const value = await refresh(
        ciApi({
          mr: {
            head_pipeline: { ...pipe(400), sha: "e".repeat(40), ref: "feat" },
          },
          pipelines: [],
        }),
      );
      expect(value.runs).toEqual([]);
    });

    it("uses a merged-result pipeline only when it was built from the head", async () => {
      const merge = "9".repeat(40);
      const mergePipeline = {
        ...pipe(600),
        sha: merge,
        ref: "refs/merge-requests/4/merge",
      };
      const current = await refresh(
        ciApi({
          mr: { head_pipeline: mergePipeline },
          commits: { [merge]: { parent_ids: ["b".repeat(40), head] } },
          jobs: { "600": [jobOf(1, "build", "success")] },
        }),
      );
      expect(current.runs.map((run) => run.id)).toEqual(["600:build"]);
      const stale = await refresh(
        ciApi({
          mr: { head_pipeline: null },
          pipelines: [mergePipeline],
          jobs: { "600": [jobOf(1, "build", "success")] },
        }),
      );
      expect(stale.runs).toEqual([]);
      const old = await refresh(
        ciApi({
          mr: { head_pipeline: mergePipeline },
          commits: {
            [merge]: { parent_ids: ["b".repeat(40), "e".repeat(40)] },
          },
          pipelines: [],
          jobs: { "600": [jobOf(1, "build", "success")] },
        }),
      );
      expect(old.runs).toEqual([]);
    });

    it("settles a pipeline stopped at a manual gate", async () => {
      const value = await refresh(
        ciApi({
          mr: { head_pipeline: pipe(500, "manual") },
          jobs: {
            "500": [
              jobOf(1, "build", "success"),
              jobOf(2, "approve", "manual"),
              jobOf(3, "deploy", "created"),
            ],
          },
        }),
      );
      expect(value.runs.map((run) => [run.name, run.status])).toEqual([
        ["build", "success"],
        ["approve", "manual"],
        ["deploy", "manual"],
      ]);
      expect(value.runs.some((run) => run.status === "pending")).toBe(false);
    });

    it("counts a failed child as passed when its trigger may fail", async () => {
      const value = await refresh(
        ciApi({
          jobs: {
            "510": [jobOf(11, "unit", "failed"), jobOf(12, "gate", "manual")],
          },
          bridges: {
            "500": [
              {
                name: "optional",
                status: "success",
                allow_failure: true,
                downstream_pipeline: pipe(510, "failed"),
              },
            ],
          },
        }),
      );
      expect(value.runs).toMatchObject([
        { name: "optional / unit (allowed to fail)", status: "success" },
        { name: "optional / gate (allowed to fail)", status: "skipped" },
      ]);
    });

    it("stops on merged, closed, missing and fork merge requests without reading CI", async () => {
      const merged = ciApi({ mr: { state: "merged" } });
      expect(await refresh(merged)).toMatchObject({
        state: "merged",
        runs: [],
      });
      expect(merged.calls).toHaveLength(1);
      expect(await refresh(ciApi({ mr: { state: "closed" } }))).toMatchObject({
        state: "closed",
      });
      expect(await refresh(ciApi({ mrStatus: 404 }))).toEqual({
        state: "missing",
        head: null,
        verified: false,
        runs: [],
      });
      const fork = ciApi({ mr: { source_project_id: 77 } });
      expect(await refresh(fork)).toMatchObject({ verified: false, runs: [] });
      expect(fork.calls).toHaveLength(1);
    });

    it("stays within the request limit", async () => {
      const bridges: Record<string, unknown[]> = {};
      for (let id = 500; id < 530; id++)
        bridges[String(id)] =
          id === 500
            ? Array.from({ length: 20 }, (_, index) => ({
                name: `c${String(index)}`,
                status: "success",
                downstream_pipeline: pipe(600 + index),
              }))
            : [];
      const api = ciApi({ bridges });
      const value = await refresh(api);
      expect(api.calls.length).toBeLessThanOrEqual(20);
      expect(value.unavailable?.length).toBeGreaterThan(0);
    });
  });

  it("reads the account and prefixes user IDs on a self-hosted instance", async () => {
    const outcome = await handle(request(mrEvent("open")), {
      config: selfHosted,
    });
    expect(outcome.calls.map((call) => call.url)).toEqual([
      "https://gitlab.example.com/api/v4/user",
    ]);
    expect(outcome.events[0]?.externalUser.id).toBe("gitlab.example.com/7");
    const hosted = await handle(request(mrEvent("open")));
    expect(hosted.calls.map((call) => call.url)).toEqual([
      "https://gitlab.com/api/v4/user",
    ]);
    expect(hosted.events[0]?.externalUser.id).toBe("7");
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
        { allowedHosts: hostsOf(), fetch: api.fetch },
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
        { allowedHosts: hostsOf(), fetch: api.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: { discussionsTruncated: true } },
      });
      const result = outcome.type === "ok" ? outcome.value.result : undefined;
      expect(result).toHaveProperty("discussions.length", 10);
    });

    function pipelineApi(
      options: {
        pipelines?: Record<string, unknown>[];
        headPipeline?: Record<string, unknown> | null;
        jobs?: Record<string, Record<string, unknown>[]>;
        bridges?: Record<string, Record<string, unknown>[]>;
        denied?: string[];
        morePipelines?: boolean;
      } = {},
    ) {
      return fakeGitLab((call) => {
        const url = new URL(call.url);
        const path = url.pathname.replace("/api/v4", "");
        if ((options.denied ?? []).some((part) => path.endsWith(part)))
          return Response.json({ message: "403 Forbidden" }, { status: 403 });
        if (path === "/projects/42/merge_requests/4")
          return Response.json({
            sha: head,
            title: "Fix",
            head_pipeline:
              options.headPipeline === undefined ? null : options.headPipeline,
          });
        if (path.endsWith("/merge_requests/4/pipelines"))
          return Response.json(options.pipelines ?? [], {
            headers: options.morePipelines ? { "x-next-page": "2" } : {},
          });
        const jobs = /\/pipelines\/(\d+)\/jobs$/.exec(path);
        if (jobs) return Response.json(options.jobs?.[jobs[1] ?? ""] ?? []);
        const bridges = /\/pipelines\/(\d+)\/bridges$/.exec(path);
        if (bridges)
          return Response.json(options.bridges?.[bridges[1] ?? ""] ?? []);
        return Response.json([]);
      });
    }

    async function pipelinesOf(api: ReturnType<typeof pipelineApi>) {
      const outcome = await callTool(
        tool("get_merge_request"),
        { project: "42", iid: 4 },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: hostsOf(), fetch: api.fetch },
      );
      if (outcome.type !== "ok") throw new Error(outcome.message);
      const result = outcome.value.result as {
        note: string;
        pipelines: Record<string, unknown> & {
          items?: Record<string, unknown>[];
        };
      };
      return { result, calls: api.calls };
    }

    const pipeline = (id: number, status: string, sha = head) => ({
      id,
      project_id: 42,
      sha,
      status,
      source: "merge_request_event",
      ref: "refs/merge-requests/4/head",
      web_url: `https://gitlab.com/acme/widgets/-/pipelines/${String(id)}`,
    });

    it("summarizes the head pipeline with failed jobs and a failed child", async () => {
      const { result, calls } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(12, "success"),
          pipelines: [
            pipeline(12, "success"),
            pipeline(11, "failed"),
            pipeline(10, "success", "e".repeat(40)),
          ],
          jobs: {
            "11": [
              {
                name: "lint",
                stage: "test",
                status: "failed",
                web_url: "https://gitlab.com/j/1",
              },
            ],
          },
          bridges: {
            "12": [
              {
                name: "trigger-child",
                status: "success",
                downstream_pipeline: {
                  id: 13,
                  project_id: 42,
                  status: "failed",
                  web_url: "https://gitlab.com/acme/widgets/-/pipelines/13",
                },
              },
            ],
          },
        }),
      );
      expect(result.note).toContain("untrusted");
      expect(result.pipelines).toMatchObject({
        sha: head,
        status: "failed",
        items: [
          {
            id: 12,
            current: true,
            outcome: "passed",
            combinedOutcome: "failed",
            downstream: [{ id: 13, outcome: "failed" }],
          },
          {
            id: 11,
            combinedOutcome: "failed",
            failedJobs: [{ name: "lint", url: "https://gitlab.com/j/1" }],
          },
        ],
      });
      expect(result.pipelines.items).toHaveLength(2);
      expect(result.pipelines).not.toHaveProperty("incomplete");
      expect(
        calls.filter((call) => call.url.includes("/pipelines?")),
      ).toHaveLength(1);
    });

    it("reports a manual gate as blocked, not passed", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(20, "manual"),
          pipelines: [pipeline(20, "manual")],
          jobs: {
            "20": [
              {
                name: "deploy",
                stage: "deploy",
                status: "manual",
                web_url: "https://gitlab.com/j/2",
              },
            ],
          },
        }),
      );
      expect(result.pipelines).toMatchObject({
        status: "blocked",
        items: [{ outcome: "blocked", manualJobs: [{ name: "deploy" }] }],
      });
    });

    it("never reports green when child pipelines cannot be read", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(30, "success"),
          pipelines: [pipeline(30, "success")],
          denied: ["/bridges"],
        }),
      );
      expect(result.pipelines).toMatchObject({
        status: "unknown",
        items: [
          {
            outcome: "passed",
            downstreamUnavailable: "GitLab answered 403: 403 Forbidden",
          },
        ],
      });
    });

    it("reports denied pipeline access as unavailable and still returns the merge request", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({ denied: ["/merge_requests/4/pipelines"] }),
      );
      expect(result.pipelines).toMatchObject({
        sha: head,
        status: "unavailable",
        error: "GitLab answered 403: 403 Forbidden",
      });
      expect(result).toHaveProperty("title", "Fix");
    });

    it("reports none without pipelines and flags a cut pipeline list", async () => {
      expect((await pipelinesOf(pipelineApi())).result.pipelines).toEqual({
        sha: head,
        status: "none",
        items: [],
      });
      const { result, calls } = await pipelinesOf(
        pipelineApi({
          pipelines: [pipeline(41, "running")],
          morePipelines: true,
        }),
      );
      expect(result.pipelines).toMatchObject({
        status: "running",
        incomplete: true,
      });
      expect(
        calls.filter((call) =>
          call.url.includes("/merge_requests/4/pipelines"),
        ),
      ).toHaveLength(2);
    });

    it("details only the newest pipelines and marks the rest unknown", async () => {
      const many = [54, 53, 52].map((id) => pipeline(id, "success"));
      const { result } = await pipelinesOf(pipelineApi({ pipelines: many }));
      expect(result.pipelines).toMatchObject({
        status: "passed",
        items: [
          { id: 54, current: true, combinedOutcome: "passed" },
          { id: 53, combinedOutcome: "passed" },
          { id: 52, detailsOmitted: true, combinedOutcome: "unknown" },
        ],
      });
    });

    it("checks grandchild pipelines and never trusts an unreadable trigger", async () => {
      const child = (id: number, status: string) => ({
        name: `trigger-${String(id)}`,
        status: "success",
        downstream_pipeline: {
          id,
          project_id: 42,
          status,
          web_url: `https://gitlab.com/acme/widgets/-/pipelines/${String(id)}`,
        },
      });
      const nested = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(60, "success"),
          bridges: {
            "60": [child(61, "success")],
            "61": [child(62, "failed")],
          },
        }),
      );
      expect(nested.result.pipelines).toMatchObject({
        status: "failed",
        items: [
          {
            downstream: [
              {
                id: 61,
                combinedOutcome: "failed",
                downstream: [{ id: 62, outcome: "failed" }],
              },
            ],
          },
        ],
      });
      const deep = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(70, "success"),
          bridges: {
            "70": [child(71, "success")],
            "71": [child(72, "success")],
          },
        }),
      );
      expect(deep.result.pipelines).toHaveProperty("status", "unknown");
      const hidden = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(80, "success"),
          bridges: {
            "80": [
              { name: "trigger", status: "success", downstream_pipeline: null },
            ],
          },
        }),
      );
      expect(hidden.result.pipelines).toMatchObject({
        status: "unknown",
        items: [{ downstream: [{ job: "trigger", outcome: "unknown" }] }],
      });
    });

    it("does not let a passed child turn a skipped pipeline green", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(90, "skipped"),
          bridges: {
            "90": [
              {
                name: "child",
                status: "success",
                downstream_pipeline: {
                  id: 91,
                  project_id: 42,
                  status: "success",
                },
              },
            ],
          },
        }),
      );
      expect(result.pipelines).toHaveProperty("status", "skipped");
    });

    it("stops paging at an older head and flags cut lists", async () => {
      const mixed = await pipelinesOf(
        pipelineApi({
          pipelines: [
            pipeline(100, "success"),
            pipeline(99, "success", "e".repeat(40)),
          ],
          morePipelines: true,
        }),
      );
      expect(mixed.result.pipelines).not.toHaveProperty("incomplete");
      expect(
        mixed.calls.filter((call) =>
          call.url.includes("/merge_requests/4/pipelines"),
        ),
      ).toHaveLength(1);
      const many = await pipelinesOf(
        pipelineApi({
          pipelines: Array.from({ length: 11 }, (_, index) =>
            pipeline(200 - index, "success"),
          ),
        }),
      );
      expect(many.result.pipelines).toHaveProperty("incomplete", true);
      expect(many.result.pipelines.items).toHaveLength(10);
    });

    it("keeps the head pipeline when the pipeline list cannot be read", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(120, "success"),
          denied: ["/merge_requests/4/pipelines"],
        }),
      );
      expect(result.pipelines).toMatchObject({
        status: "passed",
        incomplete: true,
        items: [{ id: 120, current: true }],
      });
    });

    it("reports unreadable jobs without hiding the pipeline outcome", async () => {
      const { result } = await pipelinesOf(
        pipelineApi({
          headPipeline: pipeline(110, "failed"),
          denied: ["/jobs"],
        }),
      );
      expect(result.pipelines).toMatchObject({
        status: "failed",
        items: [{ jobsUnavailable: "GitLab answered 403: 403 Forbidden" }],
      });
    });

    it("stays within the request limit and marks what it could not read", async () => {
      const api = fakeGitLab((call) => {
        const url = new URL(call.url);
        const path = url.pathname.replace("/api/v4", "");
        if (path === "/projects/42/merge_requests/4")
          return Response.json({
            sha: head,
            head_pipeline: pipeline(300, "success"),
          });
        if (path.endsWith("/merge_requests/4/pipelines"))
          return Response.json([
            pipeline(300, "success"),
            pipeline(299, "success"),
          ]);
        if (path.endsWith("/discussions"))
          return Response.json([{ id: "d", notes: [{ body: "n" }] }], {
            headers: { "x-next-page": "more" },
          });
        const bridges = /\/pipelines\/(\d+)\/bridges$/.exec(path);
        if (bridges) {
          const id = Number(bridges[1]);
          return Response.json(
            [1, 2, 3, 4, 5, 6, 7, 8].map((offset) => ({
              name: `t${String(offset)}`,
              status: "success",
              downstream_pipeline: {
                id: id * 10 + offset,
                project_id: 42,
                status: "success",
              },
            })),
          );
        }
        return Response.json([]);
      });
      const { result, calls } = await pipelinesOf(api);
      expect(calls.length).toBe(20);
      expect(
        calls.filter((call) => call.url.includes("/discussions")),
      ).toHaveLength(3);
      expect(result.pipelines).toHaveProperty("status", "unknown");
      expect(result).toHaveProperty("discussionsTruncated", true);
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
        { allowedHosts: hostsOf(), fetch: api.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: { objectRef: "42!9" }, owned: ["42!9"] },
      });
      expect(api.calls[1]?.body).toMatchObject({ title: "Draft: Add" });
    });

    it("calls only the connection's instance and refuses redirects elsewhere", async () => {
      const api = fakeGitLab((call) =>
        new URL(call.url).host === "gitlab.example.com"
          ? new Response(null, {
              status: 302,
              headers: { location: "https://gitlab.com/api/v4/projects/42" },
            })
          : Response.json({ id: 42 }),
      );
      const outcome = await callTool(
        tool("comment"),
        { project: "42", iid: 4, body: "On it" },
        { credential: "gl-token", config: selfHosted, sender },
        { allowedHosts: hostsOf(selfHosted), fetch: api.fetch },
      );
      expect(outcome.type).toBe("error");
      expect(api.calls.map((call) => new URL(call.url).host)).toEqual([
        "gitlab.example.com",
      ]);
    });

    it("posts to a self-hosted instance", async () => {
      const api = fakeGitLab(() => Response.json({ id: 3 }));
      await callTool(
        tool("comment"),
        { project: "42", iid: 4, body: "On it" },
        { credential: "gl-token", config: selfHosted, sender },
        { allowedHosts: hostsOf(selfHosted), fetch: api.fetch },
      );
      expect(api.calls.map((call) => call.url)).toEqual([
        "https://gitlab.example.com/api/v4/projects/42/merge_requests/4/notes",
      ]);
    });

    it("comments and replies with the agent's name", async () => {
      const api = fakeGitLab(() => Response.json({ id: 3 }));
      const outcome = await callTool(
        tool("comment"),
        { project: "42", iid: 4, body: "On it", discussion_id: "abc123" },
        { credential: "gl-token", config: {}, sender },
        { allowedHosts: hostsOf(), fetch: api.fetch },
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

  describe("instance setting", () => {
    async function resolve(answer: (call: Call) => Response) {
      const api = fakeGitLab(answer);
      const outcome = await callConfig(
        gitlabKind.config?.source ?? "",
        selfHosted,
        "gl-token",
        { allowedHosts: hostsOf(selfHosted), fetch: api.fetch },
        (value) => value,
      );
      return { outcome, calls: api.calls };
    }

    it("checks the token against the instance", async () => {
      const { outcome, calls } = await resolve(() => Response.json(self));
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          instance: [{ values: { url: "https://gitlab.example.com" } }],
        },
      });
      expect(calls.map((call) => call.url)).toEqual([
        "https://gitlab.example.com/api/v4/user",
      ]);
    });

    it("rejects a token the instance refuses", async () => {
      const { outcome } = await resolve(
        () => new Response(null, { status: 401 }),
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { error: { field: "instance", column: "url" } },
      });
    });

    it.each([
      ["a login page", () => new Response("<html>Sign in</html>")],
      ["other JSON", () => Response.json({ status: "ok" })],
    ])("rejects an instance that answers with %s", async (_, answer) => {
      const { outcome } = await resolve(answer);
      expect(outcome).toMatchObject({
        type: "ok",
        value: { error: { field: "instance", column: "url" } },
      });
    });
  });
});
