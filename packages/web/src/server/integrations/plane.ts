import { Type } from "typebox";

import {
  TRIGGER_MESSAGE_MAX_LENGTH,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/trigger.defn";
import type { IntegrationKind } from "@/server/integrations/kinds";

const API = String.raw`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^([A-Za-z0-9]{1,12})-([1-9][0-9]{0,9})$/;

function workspace(ctx) {
  const row = ctx.config.workspace && ctx.config.workspace[0];
  if (!row) throw new Error("The Plane connection has no workspace. Ask the user to set it in Settings > Integrations.");
  return { url: row.url.replace(/\/+$/, ""), slug: row.slug };
}

function authHeaders(credential) {
  return { "x-api-key": credential };
}

async function request(credential, url, method, path, body) {
  const response = await fetch(url + "/api/" + path, {
    method,
    headers: {
      ...authHeaders(credential),
      accept: "application/json",
      "user-agent": "agent-orchestrator",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text === "" ? null : JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: response.status, ok: response.ok, data, retryAfter: response.headers.get("retry-after") };
}

function failure(result) {
  if (result.status === 429) {
    const wait = result.retryAfter && /^[0-9]+$/.test(result.retryAfter) ? " Retry after " + result.retryAfter + " seconds." : " Retry in a minute.";
    const error = new Error("Plane answered 429: the token's rate limit is reached." + wait);
    error.status = 429;
    return error;
  }
  const detail = result.data && (result.data.error || result.data.detail || result.data.message);
  const error = new Error("Plane answered " + result.status + ": " + (typeof detail === "string" ? detail : JSON.stringify(result.data)));
  error.status = result.status;
  return error;
}

function plain(markup) {
  return String(markup || "")
    .replace(/<mention-component[^>]*entity_identifier="([^"]*)"[^>]*>(?:<\/mention-component>)?/g, "@$1")
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function api(ctx, method, path, body) {
  const { url, slug } = workspace(ctx);
  const result = await request(ctx.credential, url, method, "v1/workspaces/" + encodeURIComponent(slug) + "/" + path, body);
  if (!result.ok) throw failure(result);
  return result.data;
}
`;

const TOOL = String.raw`${API}
function uuid(value, name) {
  const text = String(value).trim().toLowerCase();
  if (!UUID.test(text)) throw new Error(name + " must be a UUID.");
  return text;
}

async function projectId(ctx, value) {
  const text = String(value).trim();
  if (UUID.test(text)) return text.toLowerCase();
  const found = (await projects(ctx)).find((item) => item.identifier.toLowerCase() === text.toLowerCase());
  if (!found) throw new Error("No project with the identifier " + text + " in this workspace.");
  return found.id;
}

async function projects(ctx) {
  const page = await api(ctx, "GET", "projects/?per_page=100");
  return (page.results || []).map((item) => ({ id: item.id, identifier: item.identifier, name: item.name }));
}

const EXPAND = "?expand=state,assignees,labels";

async function workItem(ctx, args) {
  const raw = String(args.work_item).trim();
  const key = KEY.exec(raw);
  if (key) return api(ctx, "GET", "issues/" + key[1].toUpperCase() + "-" + key[2] + "/" + EXPAND);
  if (args.project === undefined) throw new Error("Give project with a work item UUID, or use a key like PROJ-123.");
  return api(ctx, "GET", "projects/" + (await projectId(ctx, args.project)) + "/issues/" + uuid(raw, "work_item") + "/" + EXPAND);
}

function refOf(item) {
  return item.project + "/" + item.id;
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function html(text) {
  return String(text).split(/\n{2,}/).map((part) => "<p>" + escapeHtml(part).replace(/\n/g, "<br>") + "</p>").join("");
}


function person(user) {
  if (!user || typeof user !== "object") return user;
  return { id: user.id, name: user.display_name || [user.first_name, user.last_name].filter(Boolean).join(" ") };
}

function summary(item, identifier) {
  return {
    objectRef: refOf(item),
    id: item.id,
    project: item.project,
    ...(identifier ? { key: identifier + "-" + item.sequence_id } : {}),
    name: item.name,
    description: plain(item.description_html),
    state: item.state && typeof item.state === "object" ? { id: item.state.id, name: item.state.name, group: item.state.group } : item.state,
    priority: item.priority,
    assignees: (item.assignees || []).map(person),
    labels: (item.labels || []).map((label) => (label && typeof label === "object" ? { id: label.id, name: label.name } : label)),
    target_date: item.target_date,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function fields(args) {
  const body = {};
  if (args.name !== undefined) body.name = args.name;
  if (args.description !== undefined) body.description_html = html(args.description);
  if (args.state !== undefined) body.state = uuid(args.state, "state");
  if (args.priority !== undefined) body.priority = args.priority;
  if (args.assignees !== undefined) body.assignees = args.assignees.map((id) => uuid(id, "assignees"));
  if (args.labels !== undefined) body.labels = args.labels.map((id) => uuid(id, "labels"));
  if (args.target_date !== undefined) body.target_date = args.target_date;
  return body;
}

function attribute(ctx, body) {
  return ctx.sender.actingFor ? body + "\n\n(via assistant)" : "[" + ctx.sender.name + "] " + body;
}
`;

const RESOLVE = String.raw`${API}
async function resolve(config, ctx) {
  const rows = config.workspace || [];
  const reject = (message, column) => ({ error: { message, field: "workspace", row: 0, ...(column ? { column } : {}) } });
  const row = rows[0];
  if (!row) return { workspace: [] };
  const url = new URL(row.url).origin;
  const slug = String(row.slug).trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,48}$/.test(slug)) return reject("Enter the workspace slug from the Plane URL, such as acme in /acme/projects.", "slug");
  let me;
  try {
    me = await request(ctx.credential, url, "GET", "v1/users/me/");
  } catch (error) {
    return reject("Plane did not answer at " + url + ": " + error.message, "url");
  }
  if (me.status === 401 || me.status === 403) return reject("Plane refused the token. Create a personal access token in Plane under Profile settings > Personal access tokens.", "url");
  if (!me.ok || !me.data || !me.data.id) return reject("No Plane API v1 answered at " + url + " (status " + me.status + ").", "url");
  const workspace = await request(ctx.credential, url, "GET", "v1/workspaces/" + encodeURIComponent(slug) + "/projects/?per_page=1");
  if (!workspace.ok) {
    return reject(workspace.status === 404 || workspace.status === 403
      ? "The token's user " + (me.data.display_name || me.data.id) + " is not a member of the workspace " + slug + "."
      : "Plane answered " + workspace.status + " for the workspace " + slug + ".", "slug");
  }
  return { workspace: [{ values: { url, slug }, labels: { url, slug } }] };
}
`;

const HANDLER = String.raw`${API}
const MAX_TEXT = ${String(TRIGGER_MESSAGE_MAX_LENGTH)};
const SEEN_MAX = 200;

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verify(request, secret) {
  const header = (request.headers.get("x-plane-signature") || "").toLowerCase();
  if (secret === undefined || !/^[0-9a-f]{64}$/.test(header)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, request.body));
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

async function ownAccount(integration, key) {
  const cached = integration.state && integration.state.self;
  if (cached && cached.key === key) return cached;
  const { url } = workspace(integration);
  const me = await request(integration.credential, url, "GET", "v1/users/me/");
  if (!me.ok || !me.data || !me.data.id) throw new Error("Could not read the Plane user of the token: Plane answered " + me.status + ".");
  return { id: me.data.id, key };
}


function mentions(markup, id) {
  const tags = String(markup || "").match(/<mention-component[^>]*>/g) || [];
  return tags.some((tag) => tag.includes('entity_name="user_mention"') && tag.includes('entity_identifier="' + id + '"'));
}

function ids(value) {
  return Array.isArray(value) ? value.map((item) => String(item && typeof item === "object" ? item.id : item)) : [];
}

function describe(body, self) {
  const data = body.data || {};
  const activity = body.activity || {};
  if (body.event === "issue_comment" && body.action === "created" && data.issue && data.project) {
    return {
      objectRef: data.project + "/" + data.issue,
      parentRef: data.project,
      kind: "comment",
      text: plain(data.comment_html),
      mention: mentions(data.comment_html, self),
    };
  }
  if (body.event !== "issue" || !data.id || !data.project) return undefined;
  const ref = { objectRef: data.project + "/" + data.id, parentRef: data.project };
  const title = data.name || "";
  const assigned = ids(data.assignees).includes(self);
  if (body.action === "created") {
    return assigned ? { ...ref, kind: "work item assigned", text: "assigned to you: " + title + "\n\n" + plain(data.description_html), mention: true } : undefined;
  }
  if (body.action !== "updated") return undefined;
  if (activity.field === "state" || activity.field === "state_id") {
    const state = data.state && typeof data.state === "object" ? data.state.name : activity.new_value;
    return { ...ref, kind: "state changed", text: "state changed to " + state + ": " + title, ownedOnly: true };
  }
  if (activity.field === "assignees" || activity.field === "assignee_ids") {
    const added = ids(activity.new_value).includes(self) && !ids(activity.old_value).includes(self);
    return added
      ? { ...ref, kind: "work item assigned", text: "assigned to you: " + title, mention: true }
      : { ...ref, kind: "assignees changed", text: "assignees changed: " + title, ownedOnly: true };
  }
  return undefined;
}

async function digest(bytes) {
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

function subject(body) {
  const data = body.data || {};
  if (!data.project) return {};
  const id = body.event === "issue" ? data.id : data.issue;
  if (!id) return { objectRef: String(data.project) };
  return { objectRef: data.project + "/" + id, ...(body.event === "issue" ? { objectLabel: data.name } : {}) };
}

async function handle(event, integration) {
  const request = event.request;
  if (!(await verify(request, integration.signingSecret))) {
    integration.record({ reason: integration.signingSecret === undefined ? "no signing secret" : "invalid signature" });
    return { events: [], response: { status: 401, body: "Invalid signature" } };
  }
  const ok = { status: 200, body: "ok" };
  let body;
  try { body = request.json(); } catch { body = null; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    integration.record({ reason: "invalid body" });
    return { events: [], response: { status: 400, body: "invalid JSON" } };
  }
  const actor = body.activity && body.activity.actor;
  const name = actor ? [actor.first_name, actor.last_name].filter(Boolean).join(" ") : "";
  const externalUser = actor && actor.id ? {
    id: String(actor.id),
    ...(actor.display_name ? { handle: actor.display_name } : {}),
    ...(name ? { displayName: name } : {}),
  } : undefined;
  integration.record({ ...subject(body), ...(externalUser ? { externalUser } : {}) });
  const previous = integration.state || {};
  const seen = Array.isArray(previous.seen) ? previous.seen : [];
  const id = await digest(request.body);
  if (seen.includes(id)) {
    integration.record({ reason: "repeated" });
    return { events: [], response: ok };
  }
  const remember = (extra) => ({ ...previous, ...extra, seen: [...seen, id].slice(-SEEN_MAX) });
  const elsewhere = body.workspace_slug !== workspace(integration).slug;
  if (elsewhere || !actor || !actor.id) {
    integration.record({ reason: elsewhere ? "other workspace" : "unsupported" });
    return { events: [], state: remember({}), response: ok };
  }
  const account = await ownAccount(integration, await digest(new TextEncoder().encode(integration.credential)));
  const state = remember({ self: account });
  if (actor.id === account.id) {
    integration.record({ reason: "own action" });
    return { events: [], state, response: ok };
  }
  const described = describe(body, account.id);
  if (described === undefined) {
    integration.record({ reason: "unsupported" });
    return { events: [], state, response: ok };
  }
  return {
    events: [{
      externalUser,
      objectRef: described.objectRef,
      parentRef: described.parentRef,
      kind: described.kind,
      text: described.text.slice(0, MAX_TEXT),
      ...(described.mention ? { mention: true } : {}),
      ...(described.ownedOnly ? { ownedOnly: true } : {}),
    }],
    state,
    response: ok,
  };
}
`;

const COMMAND = String.raw`${API}
async function call(args, ctx) {
  const { url } = workspace(ctx);
  const result = await request(ctx.credential, url, args.method, args.path, args.body);
  return { status: result.status, ...(result.status === 429 && result.retryAfter ? { retryAfter: result.retryAfter } : {}), body: result.data };
}
`;

const REF_HELP =
  "A work item's object reference is <project-id>/<work-item-id>, and a project's is <project-id>.";

const workItemParam = Type.String({
  description:
    "The work item: a key like PROJ-123, or its UUID together with project.",
});
const projectParam = Type.String({
  description: "The project: its UUID or identifier, such as PROJ.",
});
const priority = Type.Union(
  ["urgent", "high", "medium", "low", "none"].map((value) =>
    Type.Literal(value),
  ),
);
const uuidList = (description: string) =>
  Type.Array(Type.String(), { maxItems: 50, description });
const editable = {
  description: Type.Optional(
    Type.String({
      description:
        "Plain text; blank lines separate paragraphs. Replaces the description.",
    }),
  ),
  state: Type.Optional(
    Type.String({ description: "State UUID, from plane_get_project." }),
  ),
  priority: Type.Optional(priority),
  assignees: Type.Optional(
    uuidList(
      "Member UUIDs, from plane_get_project. Replaces the assignees; an empty list clears them.",
    ),
  ),
  labels: Type.Optional(
    uuidList(
      "Label UUIDs, from plane_get_project. Replaces the labels; an empty list clears them.",
    ),
  ),
  target_date: Type.Optional(
    Type.String({ description: "Due date as YYYY-MM-DD." }),
  ),
};

export const planeKind: IntegrationKind = {
  kind: "plane",
  name: "Plane",
  credential: {
    description:
      "Personal access token of a dedicated Plane member, from Profile settings > Personal access tokens. Agent actions appear as that member.",
  },
  signingSecret: {
    description:
      "Secret key of the Plane workspace webhook, shown when the webhook is created in Workspace settings > Webhooks. Enable work item and work item comment events.",
  },
  allowedHosts: [],
  accountSource: String.raw`${API}
async function account(_input, ctx) {
  const me = await request(ctx.credential, workspace(ctx).url, "GET", "v1/users/me/");
  if (!me.ok) throw failure(me);
  return me.data?.display_name || me.data?.email;
}
`,
  emailSource: String.raw`${API}
async function lookup(user, ctx) {
  const members = await api(ctx, "GET", "members/");
  const list = Array.isArray(members) ? members : Array.isArray(members?.results) ? members.results : undefined;
  if (list === undefined) throw new Error("Plane returned no member list.");
  const found = list.find((item) => item && (String(item.id) === user.id || String(item.member?.id) === user.id));
  const email = found && (String(found.member?.id) === user.id ? found.member.email : found.email);
  return typeof email === "string" && email !== "" ? email : null;
}
`,
  hostSetting: {
    field: "workspace",
    column: "url",
    cloudHost: "api.plane.so",
  },
  config: {
    fields: [
      {
        name: "workspace",
        label: "Workspace",
        description: "The Plane instance and the workspace agents work in.",
        columns: [
          {
            name: "url",
            label: "Instance URL",
            description:
              "The https address of your Plane instance, such as https://plane.example.com.",
          },
          {
            name: "slug",
            label: "Workspace slug",
            description:
              "The workspace's part of Plane URLs, such as acme in /acme/projects.",
          },
        ],
        maxRows: 1,
      },
    ],
    source: RESOLVE,
  },
  commandSource: COMMAND,
  objectRef: {
    pattern:
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/,
    example:
      "11111111-2222-4333-8444-555555555555/66666666-7777-4888-9999-000000000000 or a project UUID",
  },
  handlers: [
    {
      name: "events",
      type: "webhook",
      maxRequestsPerHour: WEBHOOK_RATE_MAX_PER_HOUR,
      purpose: "Plane webhook for work item and work item comment events",
      source: HANDLER,
    },
  ],
  tools: [
    {
      name: "list_projects",
      description:
        "List the projects of the Plane workspace with their UUID, identifier and name.",
      parameters: Type.Object({}),
      source: `${TOOL}
async function call(args, ctx) {
  return { projects: await projects(ctx) };
}`,
    },
    {
      name: "get_project",
      description:
        "Get a Plane project with its states, labels and members, to find the UUIDs that work item tools take.",
      parameters: Type.Object({ project: projectParam }),
      source: `${TOOL}
async function call(args, ctx) {
  const id = await projectId(ctx, args.project);
  const project = await api(ctx, "GET", "projects/" + id + "/");
  const states = await api(ctx, "GET", "projects/" + id + "/states/?per_page=100");
  const labels = await api(ctx, "GET", "projects/" + id + "/labels/?per_page=100");
  const members = await api(ctx, "GET", "projects/" + id + "/members/");
  return {
    objectRef: id,
    id,
    identifier: project.identifier,
    name: project.name,
    description: project.description,
    states: (states.results || []).map((item) => ({ id: item.id, name: item.name, group: item.group })),
    labels: (labels.results || []).map((item) => ({ id: item.id, name: item.name })),
    members: (Array.isArray(members) ? members : members.results || []).map(person),
  };
}`,
    },
    {
      name: "search_work_items",
      description:
        "Search Plane work items in the workspace, or in one project, by name or key.",
      parameters: Type.Object({
        query: Type.String({ minLength: 1, maxLength: 200 }),
        project: Type.Optional(projectParam),
      }),
      source: `${TOOL}
async function call(args, ctx) {
  const params = new URLSearchParams();
  params.set("search", args.query);
  params.set("limit", "25");
  if (args.project === undefined) params.set("workspace_search", "true");
  else params.set("project_id", await projectId(ctx, args.project));
  const found = await api(ctx, "GET", "issues/search/?" + params.toString());
  return {
    workItems: (found.issues || []).map((item) => ({
      objectRef: item.project_id + "/" + item.id,
      key: item.project__identifier + "-" + item.sequence_id,
      name: item.name,
    })),
  };
}`,
    },
    {
      name: "get_work_item",
      description: `Get a Plane work item with its latest 50 comments. ${REF_HELP}`,
      parameters: Type.Object({
        work_item: workItemParam,
        project: Type.Optional(projectParam),
      }),
      source: `${TOOL}
async function call(args, ctx) {
  const item = await workItem(ctx, args);
  const project = await api(ctx, "GET", "projects/" + item.project + "/");
  const comments = await api(ctx, "GET", "projects/" + item.project + "/issues/" + item.id + "/comments/?per_page=50&expand=actor");
  return {
    ...summary(item, project.identifier),
    comments: (comments.results || []).map((comment) => ({
      id: comment.id,
      author: person(comment.actor_detail || comment.actor),
      text: plain(comment.comment_html),
      created_at: comment.created_at,
    })),
  };
}`,
    },
    {
      name: "create_work_item",
      description: `Create a Plane work item. You own it afterwards, so comments and changes on it wake you. ${REF_HELP}`,
      parameters: Type.Object({
        project: projectParam,
        name: Type.String({ minLength: 1, maxLength: 255 }),
        ...editable,
      }),
      source: `${TOOL}
async function call(args, ctx) {
  const id = await projectId(ctx, args.project);
  const item = await api(ctx, "POST", "projects/" + id + "/issues/", fields(args));
  ctx.own(refOf(item));
  const project = await api(ctx, "GET", "projects/" + id + "/").catch(() => null);
  return { objectRef: refOf(item), id: item.id, ...(project ? { key: project.identifier + "-" + item.sequence_id } : {}) };
}`,
    },
    {
      name: "update_work_item",
      description: `Change fields of a Plane work item. Fields you leave out stay as they are. ${REF_HELP}`,
      parameters: Type.Object({
        work_item: workItemParam,
        project: Type.Optional(projectParam),
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
        ...editable,
      }),
      source: `${TOOL}
async function call(args, ctx) {
  const body = fields(args);
  if (Object.keys(body).length === 0) throw new Error("Give at least one field to change.");
  const item = await workItem(ctx, args);
  const updated = await api(ctx, "PATCH", "projects/" + item.project + "/issues/" + item.id + "/", body);
  return { objectRef: refOf(updated), id: updated.id };
}`,
    },
    {
      name: "comment",
      description: `Comment on a Plane work item. The server puts your name before the comment. You own the work item afterwards, unless another active agent owns it. ${REF_HELP}`,
      parameters: Type.Object({
        work_item: workItemParam,
        project: Type.Optional(projectParam),
        body: Type.String({
          minLength: 1,
          description: "Plain text; blank lines separate paragraphs.",
        }),
      }),
      source: `${TOOL}
async function call(args, ctx) {
  const item = await workItem(ctx, args);
  const comment = await api(ctx, "POST", "projects/" + item.project + "/issues/" + item.id + "/comments/", { comment_html: html(attribute(ctx, args.body)) });
  ctx.own(refOf(item));
  return { objectRef: refOf(item), id: comment.id };
}`,
    },
  ],
};
