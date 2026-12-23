import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import type { InboundDetails } from "@/definitions/integrationEvent.defn";
import { parseResolvedConfig } from "@/server/integrations/config";
import {
  parseInboundResult,
  readInboundRecord,
} from "@/server/integrations/inbound";
import { checkKinds } from "@/server/integrations/kinds";
import { planeKind } from "@/server/integrations/plane";
import {
  callConfig,
  callHandle,
  callTool,
} from "@/server/triggers/handlerSandbox";

const BASE = "https://plane.example.com";
const HOSTS = ["plane.example.com"];
const SLUG = "acme";
const SECRET = "plane_wh_synthetic-secret";
const SELF = "99999999-9999-4999-8999-999999999999";
const ANN = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
const STATE = "44444444-4444-4444-8444-444444444444";
const config = { workspace: [{ url: BASE, slug: SLUG }] };
const time = "2026-01-01T09:00:00.000Z";

type Call = { url: string; method: string; body: unknown; key: string | null };

const urlOf = (input: string | URL | Request) =>
  typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

function fakePlane(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const raw = init?.body as Uint8Array | string | null | undefined;
    const call = {
      url: urlOf(input),
      method: init?.method ?? "GET",
      key: new Headers(init?.headers).get("x-api-key"),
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

const api = (path: string) => `${BASE}/api/v1/workspaces/${SLUG}/${path}`;

function tool(name: string) {
  return planeKind.tools.find((item) => item.name === name)?.source ?? "";
}

async function call(
  name: string,
  args: unknown,
  answer: (call: Call) => Response,
  sender: { name: string; actingFor?: { name: string } } = { name: "Dev" },
) {
  const plane = fakePlane(answer);
  const outcome = await callTool(
    tool(name),
    args,
    { credential: "plane_api_token", config, sender },
    { allowedHosts: HOSTS, fetch: plane.fetch },
  );
  return { outcome, calls: plane.calls };
}

const item = {
  id: ITEM,
  project: PROJECT,
  sequence_id: 7,
  name: "Fix login",
  description_html: "<p>Steps &amp; notes</p>",
  state: { id: STATE, name: "Todo", group: "unstarted" },
  priority: "high",
  assignees: [{ id: ANN, display_name: "ann" }],
  labels: [],
};

function standard(call: Call): Response {
  if (call.url === api("issues/WEB-7/?expand=state,assignees,labels"))
    return Response.json(item);
  if (call.url === api(`projects/${PROJECT}/`))
    return Response.json({ id: PROJECT, identifier: "WEB", name: "Web" });
  if (call.url.startsWith(api(`projects/${PROJECT}/issues/${ITEM}/comments/`)))
    return call.method === "POST"
      ? Response.json({ id: "c1" }, { status: 201 })
      : Response.json({
          results: [
            {
              id: "c0",
              actor_detail: { id: ANN, display_name: "ann" },
              comment_html: `<p>Hi <mention-component entity_name="user_mention" entity_identifier="${SELF}"></mention-component></p>`,
              created_at: time,
            },
          ],
        });
  if (call.url === api("projects/?per_page=100"))
    return Response.json({
      results: [{ id: PROJECT, identifier: "WEB", name: "Web" }],
    });
  if (call.url === api(`projects/${PROJECT}/issues/`))
    return Response.json({ ...item, id: ITEM }, { status: 201 });
  return new Response("not found", { status: 404 });
}

function event(payload: unknown, signature?: string) {
  const body = new TextEncoder().encode(JSON.stringify(payload));
  return {
    type: "webhook" as const,
    time,
    request: {
      id: "r1",
      method: "POST",
      query: "",
      headers: [
        ["x-plane-event", "issue"],
        [
          "x-plane-signature",
          signature ?? createHmac("sha256", SECRET).update(body).digest("hex"),
        ],
      ] as [string, string][],
      body,
    },
  };
}

async function handle(
  payload: unknown,
  options: { state?: unknown; signature?: string } = {},
) {
  const plane = fakePlane((call) =>
    call.url === `${BASE}/api/v1/users/me/`
      ? Response.json({ id: SELF, display_name: "orchestrator" })
      : new Response("", { status: 404 }),
  );
  const recorded: InboundDetails = {};
  const outcome = await callHandle(
    planeKind.handlers[0]?.source ?? "",
    event(payload, options.signature),
    {
      kind: "plane",
      credential: "plane_api_token",
      signingSecret: SECRET,
      config,
      state: options.state ?? null,
    },
    "handle(event, integration)",
    {
      allowedHosts: HOSTS,
      fetch: plane.fetch,
      onRecord: (details) =>
        Object.assign(
          recorded,
          readInboundRecord(details, (text) => text),
        ),
    },
    parseInboundResult,
  );
  if (outcome.type === "error") throw new Error(outcome.message);
  return { ...outcome.value, recorded, calls: plane.calls };
}

const ann = { id: ANN, display_name: "ann", first_name: "Ann", last_name: "" };

function comment(html: string, actor = ann) {
  return {
    event: "issue_comment",
    action: "created",
    workspace_slug: SLUG,
    data: { id: "c9", issue: ITEM, project: PROJECT, comment_html: html },
    activity: { field: null, actor },
  };
}

function update(field: string, oldValue: unknown, newValue: unknown) {
  return {
    event: "issue",
    action: "updated",
    workspace_slug: SLUG,
    data: { ...item, assignees: [{ id: SELF }] },
    activity: {
      field,
      old_value: oldValue,
      new_value: newValue,
      actor: ann,
    },
  };
}

describe("planeKind", () => {
  it("is a valid kind whose host comes from the workspace setting", () => {
    expect(checkKinds([planeKind])).toHaveLength(1);
    expect(planeKind.allowedHosts).toEqual([]);
    expect(planeKind.hostSetting).toEqual({
      field: "workspace",
      column: "url",
      cloudHost: "api.plane.so",
    });
    const pattern = planeKind.objectRef?.pattern;
    expect(pattern?.test(`${PROJECT}/${ITEM}`)).toBe(true);
    expect(pattern?.test(PROJECT)).toBe(true);
    expect(pattern?.test("WEB-7")).toBe(false);
  });

  describe("resolve", () => {
    async function resolve(answer: (call: Call) => Response) {
      const plane = fakePlane(answer);
      const outcome = await callConfig(
        planeKind.config?.source ?? "",
        { workspace: [{ url: `${BASE}/acme/projects`, slug: "Acme" }] },
        "plane_api_token",
        { allowedHosts: HOSTS, fetch: plane.fetch },
        (value) => parseResolvedConfig(planeKind, { workspace: 1 }, value),
      );
      if (outcome.type === "error") throw new Error(outcome.message);
      return { result: outcome.value, calls: plane.calls };
    }

    it("stores the instance origin and the slug after checking the token and workspace", async () => {
      const { result, calls } = await resolve((call) =>
        call.url.endsWith("/users/me/")
          ? Response.json({ id: SELF })
          : Response.json({ results: [] }),
      );
      expect(result).toEqual({
        type: "ok",
        config: {
          workspace: [
            {
              values: { url: BASE, slug: SLUG },
              labels: { url: BASE, slug: SLUG },
            },
          ],
        },
      });
      expect(calls.map((item) => [item.url, item.key])).toEqual([
        [`${BASE}/api/v1/users/me/`, "plane_api_token"],
        [api("projects/?per_page=1"), "plane_api_token"],
      ]);
    });

    it.each([
      [401, "users", "url", "refused the token"],
      [404, "users", "url", "No Plane API v1"],
      [404, "projects", "slug", "not a member of the workspace acme"],
    ] as const)(
      "refuses a %i from %s on the %s column",
      async (status, failing, column, message) => {
        const { result } = await resolve((call) =>
          call.url.includes(failing)
            ? new Response("{}", { status })
            : Response.json({ id: SELF }),
        );
        expect(result).toMatchObject({
          type: "rejected",
          problem: {
            field: "workspace",
            row: 0,
            column,
            message: expect.stringContaining(message) as unknown,
          },
        });
      },
    );
  });

  describe("tools", () => {
    it("comments with the agent's name as escaped HTML, by key, and owns the work item", async () => {
      const { outcome, calls } = await call(
        "comment",
        { work_item: "web-7", body: "Done <b>now</b>\n\nNext" },
        standard,
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: { objectRef: `${PROJECT}/${ITEM}`, id: "c1" },
          owned: [`${PROJECT}/${ITEM}`],
        },
      });
      expect(calls.at(-1)).toEqual({
        url: api(`projects/${PROJECT}/issues/${ITEM}/comments/`),
        method: "POST",
        key: "plane_api_token",
        body: {
          comment_html: "<p>[Dev] Done &lt;b&gt;now&lt;/b&gt;</p><p>Next</p>",
        },
      });
    });

    it("gets a work item with plain-text description and comments", async () => {
      const { outcome } = await call(
        "get_work_item",
        { work_item: "WEB-7" },
        standard,
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: {
            objectRef: `${PROJECT}/${ITEM}`,
            key: "WEB-7",
            description: "Steps & notes",
            state: { id: STATE, name: "Todo", group: "unstarted" },
            assignees: [{ id: ANN, name: "ann" }],
            comments: [
              {
                id: "c0",
                author: { id: ANN, name: "ann" },
                text: `Hi @${SELF}`,
              },
            ],
          },
          owned: [],
        },
      });
    });

    it("creates a work item in a project named by identifier and owns it", async () => {
      const { outcome, calls } = await call(
        "create_work_item",
        {
          project: "web",
          name: "New",
          priority: "low",
          state: STATE,
          assignees: [ANN],
        },
        standard,
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: { objectRef: `${PROJECT}/${ITEM}`, key: "WEB-7" },
          owned: [`${PROJECT}/${ITEM}`],
        },
      });
      expect(calls.find((item) => item.method === "POST")?.body).toEqual({
        name: "New",
        priority: "low",
        state: STATE,
        assignees: [ANN],
      });
    });

    it("owns a created work item even when the key lookup fails", async () => {
      const { outcome } = await call(
        "create_work_item",
        { project: PROJECT, name: "New" },
        (request) =>
          request.method === "POST"
            ? standard(request)
            : new Response("{}", { status: 429 }),
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: {
          result: { objectRef: `${PROJECT}/${ITEM}` },
          owned: [`${PROJECT}/${ITEM}`],
        },
      });
    });

    it.each([
      ["QA-1217", "QA", 1217],
      ["C2S-296", "C2S", 296],
    ])(
      "sends the query %s when searching one project",
      async (query, identifier, sequence) => {
        const { outcome, calls } = await call(
          "search_work_items",
          { query, project: PROJECT },
          (request) => {
            const url = new URL(request.url);
            return url.pathname === new URL(api("issues/search/")).pathname &&
              url.searchParams.get("search") === query
              ? Response.json({
                  issues: [
                    {
                      id: ITEM,
                      name: `Synthetic ${query}`,
                      project_id: PROJECT,
                      project__identifier: identifier,
                      sequence_id: sequence,
                    },
                  ],
                })
              : Response.json({ issues: [] });
          },
        );
        expect(calls.map((request) => request.url)).toEqual([
          api(`issues/search/?search=${query}&limit=25&project_id=${PROJECT}`),
        ]);
        expect(outcome).toMatchObject({
          type: "ok",
          value: {
            result: {
              workItems: [
                {
                  objectRef: `${PROJECT}/${ITEM}`,
                  key: query,
                  name: `Synthetic ${query}`,
                },
              ],
            },
          },
        });
      },
    );

    it("searches the whole workspace without a project", async () => {
      const { calls } = await call(
        "search_work_items",
        { query: "login & signup" },
        () => Response.json({ issues: [] }),
      );
      expect(calls.map((request) => request.url)).toEqual([
        api(
          "issues/search/?search=login+%26+signup&limit=25&workspace_search=true",
        ),
      ]);
    });

    it("refuses an update without fields and a work item UUID without project", async () => {
      expect(
        (await call("update_work_item", { work_item: "WEB-7" }, standard))
          .outcome,
      ).toMatchObject({
        type: "error",
        message: expect.stringContaining("at least one field") as unknown,
      });
      expect(
        (await call("get_work_item", { work_item: ITEM }, standard)).outcome,
      ).toMatchObject({
        type: "error",
        message: expect.stringContaining("Give project") as unknown,
      });
    });

    it("tells the agent when to retry after a rate limit", async () => {
      const { outcome } = await call("list_projects", {}, () =>
        Response.json(
          { detail: "throttled" },
          { status: 429, headers: { "retry-after": "17" } },
        ),
      );
      expect(outcome).toMatchObject({
        type: "error",
        message: expect.stringContaining("Retry after 17 seconds") as unknown,
      });
    });

    it("sends a command request to the instance and returns status and body", async () => {
      const plane = fakePlane(() => Response.json({ id: SELF }));
      const outcome = await callTool(
        planeKind.commandSource ?? "",
        { method: "GET", path: "v1/users/me/" },
        { credential: "plane_api_token", config, sender: { name: "" } },
        { allowedHosts: HOSTS, fetch: plane.fetch },
      );
      expect(outcome).toMatchObject({
        type: "ok",
        value: { result: { status: 200, body: { id: SELF } } },
      });
      expect(plane.calls[0]?.url).toBe(`${BASE}/api/v1/users/me/`);
    });
  });

  describe("webhook", () => {
    it("refuses a missing or forged signature without calling Plane", async () => {
      for (const signature of ["", "0".repeat(64)]) {
        const outcome = await handle(comment("<p>hi</p>"), { signature });
        expect(outcome.response?.status).toBe(401);
        expect(outcome.recorded).toEqual({ reason: "invalid signature" });
        expect(outcome.events).toEqual([]);
        expect(outcome.calls).toEqual([]);
      }
    });

    it("turns a comment into an event and a mention of the account into a mention", async () => {
      const outcome = await handle(
        comment(
          `<p>Please <mention-component entity_name="user_mention" entity_identifier="${SELF}"></mention-component> check</p>`,
        ),
      );
      expect(outcome.events).toEqual([
        {
          externalUser: { id: ANN, handle: "ann", displayName: "Ann" },
          objectRef: `${PROJECT}/${ITEM}`,
          parentRef: PROJECT,
          kind: "comment",
          text: `Please @${SELF} check`,
          mention: true,
        },
      ]);
      const plain = await handle(comment("<p>Thanks</p>"));
      expect(plain.events[0]).not.toHaveProperty("mention");
    });

    it("drops a repeated delivery and caches the account", async () => {
      const payload = comment("<p>once</p>");
      const first = await handle(payload);
      expect(first.events).toHaveLength(1);
      expect(first.calls).toHaveLength(1);
      const again = await handle(payload, { state: first.state?.value });
      expect(again.events).toEqual([]);
      expect(again.recorded).toMatchObject({
        reason: "repeated",
        externalUser: { id: ANN, handle: "ann", displayName: "Ann" },
        objectRef: `${PROJECT}/${ITEM}`,
      });
      expect(again.calls).toEqual([]);
      const next = await handle(comment("<p>twice</p>"), {
        state: first.state?.value,
      });
      expect(next.events).toHaveLength(1);
      expect(next.calls).toEqual([]);
    });

    it("ignores the account's own actions and other workspaces", async () => {
      expect(
        (await handle(comment("<p>mine</p>", { ...ann, id: SELF }))).events,
      ).toEqual([]);
      const other = await handle({
        ...comment("<p>x</p>"),
        workspace_slug: "other",
      });
      expect(other.events).toEqual([]);
      expect(other.recorded.reason).toBe("other workspace");
      expect(other.calls).toEqual([]);
    });

    it("marks assignment to the account as a mention and other changes as owned only", async () => {
      expect(
        (await handle(update("assignees", [ANN], [ANN, SELF]))).events,
      ).toEqual([
        expect.objectContaining({
          objectRef: `${PROJECT}/${ITEM}`,
          kind: "work item assigned",
          mention: true,
        }),
      ]);
      expect((await handle(update("state", "a", STATE))).events).toEqual([
        expect.objectContaining({
          kind: "state changed",
          text: "state changed to Todo: Fix login",
          ownedOnly: true,
        }),
      ]);
      expect((await handle(update("priority", "low", "high"))).events).toEqual(
        [],
      );
      expect((await handle(update("assignee_ids", [], [ANN]))).events).toEqual([
        expect.objectContaining({
          kind: "assignees changed",
          ownedOnly: true,
        }),
      ]);
      expect((await handle(update("state_id", "a", STATE))).events).toEqual([
        expect.objectContaining({ kind: "state changed", ownedOnly: true }),
      ]);
      const created = {
        ...update("state", null, null),
        action: "created",
        activity: { field: null, actor: ann },
      };
      expect((await handle(created)).events).toEqual([
        expect.objectContaining({
          kind: "work item assigned",
          mention: true,
          text: "assigned to you: Fix login\n\nSteps & notes",
        }),
      ]);
      expect(
        (
          await handle({
            ...created,
            data: { ...item, assignees: [{ id: ANN }] },
          })
        ).events,
      ).toEqual([]);
    });
  });
});
