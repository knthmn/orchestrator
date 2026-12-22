import { Type } from "typebox";

import {
  TRIGGER_MESSAGE_MAX_LENGTH,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/trigger.defn";
import { ghCli } from "@/server/integrations/clis";
import type { IntegrationKind } from "@/server/integrations/kinds";

const API = `
const API_URL = "https://api.github.com";
const REPO = /^[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+$/;

async function api(ctx, method, path, body) {
  const response = await fetch(API_URL + path, {
    method,
    headers: {
      authorization: "Bearer " + ctx.credential,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "agent-orchestrator",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const data = text === "" ? null : JSON.parse(text);
  if (!response.ok) {
    const detail = data && data.errors ? " " + JSON.stringify(data.errors) : "";
    throw new Error("GitHub answered " + response.status + ": " + ((data && data.message) || response.statusText) + detail);
  }
  return data;
}

function target(args) {
  if (!REPO.test(args.repo)) throw new Error("repo must look like owner/name.");
  if (!Number.isInteger(args.number) || args.number < 1) throw new Error("number must be a positive integer.");
  return { path: "/repos/" + args.repo, objectRef: args.repo.toLowerCase() + "#" + args.number };
}

function attribute(ctx, body) {
  return ctx.sender.actingFor ? body + "\\n\\n(via assistant)" : "[" + ctx.sender.name + "] " + body;
}
`;

const HANDLER = `
const MAX_TEXT = ${String(TRIGGER_MESSAGE_MAX_LENGTH)};

async function verify(request, secret) {
  const header = request.headers.get("x-hub-signature-256") || "";
  if (secret === undefined || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, request.body));
  const expected = "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

async function ownAccount(integration) {
  if (integration.account) return integration.account;
  if (integration.state && integration.state.self) return integration.state.self;
  const response = await fetch("https://api.github.com/user", {
    headers: {
      authorization: "Bearer " + integration.credential,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "agent-orchestrator",
    },
  });
  if (!response.ok) {
    throw new Error("Could not read the GitHub account of the credential: GitHub answered " + response.status + ".");
  }
  const user = await response.json();
  return { id: user.id, login: user.login };
}

function join(...parts) {
  return parts.filter((part) => typeof part === "string" && part.trim() !== "").join("\\n\\n");
}

function describe(name, body) {
  const repo = body.repository && body.repository.full_name;
  const action = body.action;
  if (!repo) return undefined;
  const ref = (number) => repo.toLowerCase() + "#" + number;
  if (name === "issues" && (action === "opened" || action === "closed")) {
    const issue = body.issue;
    return {
      objectRef: ref(issue.number),
      kind: "issue " + action,
      text: action === "opened" ? join(issue.title, issue.body, issue.html_url) : join("closed: " + issue.title, issue.html_url),
    };
  }
  if (name === "issue_comment" && action === "created") {
    return {
      objectRef: ref(body.issue.number),
      kind: "comment",
      text: join(body.comment.body, body.comment.html_url),
    };
  }
  if (name === "pull_request" && (action === "opened" || action === "closed")) {
    const pr = body.pull_request;
    if (action === "opened") {
      return { objectRef: ref(pr.number), kind: "pull request opened", text: join(pr.title, pr.body, pr.html_url) };
    }
    const merged = pr.merged === true;
    return {
      objectRef: ref(pr.number),
      kind: merged ? "pull request merged" : "pull request closed",
      text: join((merged ? "merged: " : "closed: ") + pr.title, pr.html_url),
    };
  }
  if (name === "pull_request_review" && action === "submitted") {
    const review = body.review;
    const state = String(review.state || "").toLowerCase();
    if (state === "commented" && !(review.body || "").trim()) return undefined;
    const label = state.replace("_", " ");
    return {
      objectRef: ref(body.pull_request.number),
      kind: "review " + label,
      text: join(label, review.body, review.html_url),
    };
  }
  if (name === "pull_request_review_comment" && action === "created") {
    const comment = body.comment;
    const line = comment.line ?? comment.original_line;
    return {
      objectRef: ref(body.pull_request.number),
      kind: "review comment",
      text: join(comment.path + (line == null ? "" : ":" + line), comment.body, comment.html_url),
    };
  }
  return undefined;
}

async function handle(event, integration) {
  const request = event.request;
  if (!(await verify(request, integration.signingSecret))) {
    return { events: [], response: { status: 401, body: "Invalid signature" } };
  }
  const ok = { status: 200, body: "ok" };
  const name = request.headers.get("x-github-event");
  if (name === "ping") return { events: [], response: ok };
  const body = request.json();
  const routing = body.installation && body.installation.id ? { routingKey: String(body.installation.id) } : {};
  const described = describe(name, body);
  if (described === undefined || !body.sender) return { events: [], response: ok };
  const account = await ownAccount(integration);
  const state = integration.account ? undefined : { ...(integration.state || {}), self: account };
  const kept = state === undefined ? {} : { state };
  if (body.sender.id === account.id) return { events: [], ...kept, response: ok };
  const handle = account.login.endsWith("[bot]") ? account.login.slice(0, -5) : account.login;
  const mention = new RegExp("(^|[^A-Za-z0-9-])@" + handle + "(?![A-Za-z0-9-])", "i").test(described.text);
  return {
    ...routing,
    events: [{
      externalUser: { id: String(body.sender.id), handle: body.sender.login },
      objectRef: described.objectRef,
      parentRef: String(body.repository.full_name).toLowerCase(),
      kind: described.kind,
      text: described.text.slice(0, MAX_TEXT),
      ...(mention ? { mention: true } : {}),
    }],
    ...kept,
    response: ok,
  };
}
`;

const REF_HELP =
  "Object references look like owner/repo#123 in lower case, for issues and pull requests alike, and owner/repo for a whole repository.";

const repo = Type.String({ description: "Repository as owner/name." });
const number = Type.Integer({
  minimum: 1,
  description: "Issue or pull request number.",
});

export const githubKind: IntegrationKind = {
  kind: "github",
  name: "GitHub",
  credential: {
    description:
      "Use a GitHub App installation or a fine-grained or classic personal access token. Command access is granted separately.",
    minted: "github_app",
  },
  signingSecret: {
    description:
      "Secret of the GitHub webhook. Enter the same value in the webhook settings on GitHub, with content type application/json.",
  },
  allowedHosts: ["api.github.com"],
  cli: ghCli,
  emailSource: `${API}
async function lookup(user, ctx) {
  if (!/^[1-9][0-9]*$/.test(user.id)) return null;
  const data = await api(ctx, "GET", "/user/" + user.id);
  if (data === null || typeof data !== "object") throw new Error("GitHub returned no user.");
  return typeof data.email === "string" ? data.email : null;
}
`,
  objectRef: {
    pattern: /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:#[1-9][0-9]*)?$/,
    example: "owner/repo#12 or owner/repo",
  },
  handlers: [
    {
      name: "events",
      type: "webhook",
      maxRequestsPerHour: WEBHOOK_RATE_MAX_PER_HOUR,
      purpose:
        "GitHub webhook for issues, issue comments, pull requests, pull request reviews and review comments",
      source: HANDLER,
    },
  ],
  tools: [
    {
      name: "comment",
      description: `Comment on a GitHub issue or pull request. The server puts your name before the comment. ${REF_HELP}`,
      parameters: Type.Object({
        repo,
        number,
        body: Type.String({ description: "Comment in Markdown." }),
      }),
      source: `${API}
async function call(args, ctx) {
  const { path, objectRef } = target(args);
  const comment = await api(ctx, "POST", path + "/issues/" + args.number + "/comments", { body: attribute(ctx, args.body) });
  return { objectRef, id: comment.id, url: comment.html_url };
}`,
    },
    {
      name: "review",
      description: `Review a GitHub pull request: approve, request changes or comment, with optional line comments. The server puts your name before the review and each line comment. ${REF_HELP}`,
      parameters: Type.Object({
        repo,
        number,
        event: Type.Union(
          [
            Type.Literal("APPROVE"),
            Type.Literal("REQUEST_CHANGES"),
            Type.Literal("COMMENT"),
          ],
          { description: "Review outcome." },
        ),
        body: Type.String({ description: "Review summary in Markdown." }),
        comments: Type.Optional(
          Type.Array(
            Type.Object({
              path: Type.String({ description: "File path in the PR." }),
              line: Type.Integer({
                minimum: 1,
                description: "Line in the new version of the file.",
              }),
              body: Type.String({ description: "Comment in Markdown." }),
            }),
          ),
        ),
      }),
      source: `${API}
async function call(args, ctx) {
  const { path, objectRef } = target(args);
  const review = await api(ctx, "POST", path + "/pulls/" + args.number + "/reviews", {
    event: args.event,
    body: attribute(ctx, args.body),
    comments: (args.comments || []).map((comment) => ({ path: comment.path, line: comment.line, side: "RIGHT", body: attribute(ctx, comment.body) })),
  });
  return { objectRef, id: review.id, state: review.state, url: review.html_url };
}`,
    },
    {
      name: "create_pull_request",
      description: `Open a GitHub pull request from a pushed branch. You own the new pull request, so reviews and comments on it wake you. If you open a pull request with gh instead, call claim_object with its reference. ${REF_HELP}`,
      parameters: Type.Object({
        repo,
        head: Type.String({ description: "Branch with the changes." }),
        base: Type.String({ description: "Branch to merge into." }),
        title: Type.String(),
        body: Type.String({ description: "Description in Markdown." }),
        draft: Type.Optional(Type.Boolean()),
      }),
      source: `${API}
async function call(args, ctx) {
  if (!REPO.test(args.repo)) throw new Error("repo must look like owner/name.");
  const pr = await api(ctx, "POST", "/repos/" + args.repo + "/pulls", {
    head: args.head,
    base: args.base,
    title: args.title,
    body: args.body,
    draft: args.draft === true,
  });
  const objectRef = pr.base.repo.full_name.toLowerCase() + "#" + pr.number;
  ctx.own(objectRef);
  return { objectRef, number: pr.number, url: pr.html_url };
}`,
    },
  ],
};
