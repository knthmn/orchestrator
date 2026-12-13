import type {
  CommandPermission,
  PermissionName,
} from "@/server/integrations/githubApp";

export type CommandKind = "github" | "notion";
export type CommandRequest = {
  connectionId?: string;
  args?: string[];
  repository?: string;
  permission?: string;
};

type Invocation = {
  argv: string[];
  operation: "api" | "pages" | "repo" | "release" | "issue" | "pr";
  permission?: CommandPermission;
};

const gh = "/usr/bin/gh";
const ntn = "/usr/local/bin/ntn";
const repoPattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/;
const idPattern = /^(?:[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i;

function apiOptions(kind: CommandKind, flags: string[]) {
  let method: string | undefined;
  let hasData = false;
  for (let i = 0; i < flags.length; i++) {
    const key = flags[i];
    const value = flags[++i];
    if (value === undefined) return;
    if (key === "-X" || key === "--method") {
      if (method || !["GET", "POST", "PATCH", "PUT", "DELETE"].includes(value))
        return;
      method = value;
    } else if (kind === "github" && (key === "-f" || key === "--raw-field")) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_[\]-]*=/.test(value)) return;
      hasData = true;
    } else if (kind === "notion" && (key === "-d" || key === "--data")) {
      try {
        if (!value.startsWith("{") || !JSON.parse(value)) return;
      } catch {
        return;
      }
      hasData = true;
    } else return;
  }
  return method ?? (hasData ? "POST" : "GET");
}

function apiInvocation(
  kind: CommandKind,
  input: CommandRequest,
  args: string[],
): Invocation | undefined {
  const endpoint = args[1]?.replace(/^\//, "");
  if (
    !endpoint ||
    !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*(?:\?[a-zA-Z0-9_=&%+.-]+)?$/.test(
      endpoint,
    )
  )
    return;
  const parts = (endpoint.split("?")[0] ?? "").split("/");
  if (parts.some((p) => p === "." || p === "..")) return;
  const method = apiOptions(kind, args.slice(2));
  if (!method) return;
  if (kind === "notion")
    return parts[0] === "v1" && parts[1] !== "oauth" && parts.length > 1
      ? { operation: "api", argv: [ntn, "api", endpoint, ...args.slice(2)] }
      : undefined;
  if (
    parts[0] !== "repos" ||
    `${parts[1]}/${parts[2]}`.toLowerCase() !== input.repository?.toLowerCase()
  )
    return;
  const family = parts[3];
  let name: PermissionName;
  switch (family) {
    case undefined:
    case "languages":
    case "topics":
    case "contributors":
      name = "metadata";
      break;
    case "issues":
    case "milestones":
    case "labels":
      name = "issues";
      break;
    case "pulls":
      name = "pull_requests";
      break;
    case "actions":
      name = "actions";
      break;
    case "check-runs":
    case "check-suites":
      name = "checks";
      break;
    case "tags":
    case "contents":
    case "git":
    case "branches":
    case "releases":
    case "commits":
    case "compare":
      name = "contents";
      break;
    default:
      return;
  }
  const level = method === "GET" ? "read" : "write";
  if (name === "metadata" && level !== "read") return;
  const permission: CommandPermission = `${name}:${level}`;
  if (input.permission !== undefined && input.permission !== permission) return;
  return {
    operation: "api",
    permission,
    argv: [gh, "api", endpoint, ...args.slice(2)],
  };
}

export function commandInvocation(
  kind: CommandKind,
  input: CommandRequest,
): Invocation | undefined {
  const args = input.args ?? [];
  if (args.length > 40 || args.some((arg) => arg.includes("\0"))) return;
  if (kind === "notion") {
    if (input.repository !== undefined || input.permission !== undefined)
      return;
    if (args[0] === "api") return apiInvocation(kind, input, args);
    if (
      args.length === 3 &&
      args[0] === "pages" &&
      args[1] === "get" &&
      idPattern.test(args[2] ?? "")
    )
      return { operation: "pages", argv: [ntn, ...args, "--json"] };
    return;
  }
  const repo = input.repository;
  if (!repo || !repoPattern.test(repo) || /\/(?:\.|\.\.)$/.test(repo)) return;
  if (args[0] === "api") return apiInvocation(kind, input, args);
  if (input.permission !== undefined) return;
  if (args[0] === "release" && args[1] === "list" && args.length === 2)
    return {
      operation: "release",
      argv: [gh, ...args, "--repo", repo],
      permission: "contents:read",
    };
  const [group, action, number] = args;
  if (group === "repo" && action === "view" && args.length === 2)
    return {
      argv: [
        gh,
        "repo",
        "view",
        repo,
        "--json",
        "nameWithOwner,description,url",
      ],
      operation: "repo",
      permission: "metadata:read",
    };
  if (group !== "issue" && group !== "pr") return;
  if (
    !(action === "list" && args.length === 2) &&
    !(
      action === "view" &&
      args.length === 3 &&
      /^[1-9]\d{0,9}$/.test(number ?? "")
    )
  )
    return;
  return {
    argv: [
      gh,
      ...args,
      "--repo",
      repo,
      "--json",
      action === "view"
        ? "number,title,url,state,body"
        : "number,title,url,state",
    ],
    operation: group,
    permission: group === "issue" ? "issues:read" : "pull_requests:read",
  };
}
