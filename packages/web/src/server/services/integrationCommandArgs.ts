import { posix } from "node:path";

import { cliPath } from "@/server/integrations/clis";

export type CommandKind =
  | "gh"
  | "git"
  | "notion"
  | "glab"
  | "gitlab_git"
  | "plane";
export type CommandRequest = {
  connection?: string;
  args?: string[];
  repository?: string;
  cwd?: string;
};

type Invocation =
  | { argv: string[]; operation: "api" | "pages" }
  | {
      operation: "request";
      method: string;
      path: string;
      body: unknown;
    }
  | {
      argv: string[];
      operation: "gh" | "git";
      repository: string;
      cwd: string | undefined;
    }
  | {
      argv: string[];
      operation: "glab" | "gitlab_git";
      project: string | undefined;
      cwd: string | undefined;
    };

const ntn = cliPath("ntn");
const glab = cliPath("glab");
const gh = cliPath("gh");
const projectPattern = /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+){1,20}$/;
const repoPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/;
const idPattern = /^(?:[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i;

function notionApi(args: string[]): Invocation | undefined {
  const endpoint = args[1]?.replace(/^\//, "");
  if (
    !endpoint ||
    !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*(?:\?[a-zA-Z0-9_=&%+.-]+)?$/.test(
      endpoint,
    )
  )
    return;
  const parts = (endpoint.split("?")[0] ?? "").split("/");
  if (
    parts[0] !== "v1" ||
    parts[1] === "oauth" ||
    parts.length < 2 ||
    parts.some((p) => p === "." || p === "..")
  )
    return;
  let hasMethod = false;
  for (let i = 2; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (value === undefined) return;
    if (flag === "-X" || flag === "--method") {
      if (
        hasMethod ||
        !["GET", "POST", "PATCH", "PUT", "DELETE"].includes(value)
      )
        return;
      hasMethod = true;
    } else if (flag === "-d" || flag === "--data") {
      try {
        if (!value.startsWith("{") || !JSON.parse(value)) return;
      } catch {
        return;
      }
    } else return;
  }
  return { operation: "api", argv: [ntn, "api", endpoint, ...args.slice(2)] };
}

function planeApi(args: string[]): Invocation | undefined {
  const endpoint = args[1]?.replace(/^\//, "");
  if (
    !endpoint ||
    !/^v1\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\/?(?:\?[a-zA-Z0-9_=&%+.,-]+)?$/.test(
      endpoint,
    ) ||
    (endpoint.split("?")[0] ?? "")
      .split("/")
      .some((p) => p === "." || p === "..")
  )
    return;
  let method: string | undefined;
  let body: unknown;
  for (let i = 2; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (value === undefined) return;
    if (flag === "-X" || flag === "--method") {
      if (
        method !== undefined ||
        !["GET", "POST", "PATCH", "PUT", "DELETE"].includes(value)
      )
        return;
      method = value;
    } else if ((flag === "-d" || flag === "--data") && body === undefined) {
      try {
        body = JSON.parse(value);
      } catch {
        return;
      }
      if (typeof body !== "object" || body === null || Array.isArray(body))
        return;
    } else return;
  }
  return {
    operation: "request",
    method: method ?? (body === undefined ? "GET" : "POST"),
    path: endpoint,
    body,
  };
}

export function commandInvocation(
  kind: CommandKind,
  input: CommandRequest,
): Invocation | undefined {
  const { args, repository, cwd } = input;
  if (
    !Array.isArray(args) ||
    args.length > (kind === "notion" || kind === "plane" ? 40 : 256) ||
    args.some(
      (arg) =>
        typeof arg !== "string" ||
        arg.includes("\0") ||
        arg.length > (kind === "notion" ? 8192 : 32768),
    )
  )
    return;
  if (kind === "notion" || kind === "plane") {
    if (
      Object.keys(input).some((key) => key !== "args" && key !== "connection")
    )
      return;
    if (kind === "plane") return args[0] === "api" ? planeApi(args) : undefined;
    if (args[0] === "api") return notionApi(args);
    if (
      args.length === 3 &&
      args[0] === "pages" &&
      args[1] === "get" &&
      idPattern.test(args[2] ?? "")
    )
      return { operation: "pages", argv: [ntn, ...args, "--json"] };
    return;
  }
  if (kind === "glab" || kind === "gitlab_git") {
    if (
      Object.keys(input).some(
        (key) => !["args", "connection", "repository", "cwd"].includes(key),
      )
    )
      return;
    if (
      repository !== undefined &&
      (!projectPattern.test(repository) ||
        repository.length > 255 ||
        repository.split("/").some((part) => part === "." || part === ".."))
    )
      return;
    if (
      cwd !== undefined &&
      (!posix.isAbsolute(cwd) || cwd.includes("\0") || cwd.length > 4096)
    )
      return;
    if (
      kind === "gitlab_git" &&
      (cwd === undefined || repository !== undefined)
    )
      return;
    return {
      operation: kind,
      project: repository,
      cwd,
      argv: [kind === "glab" ? glab : "/usr/bin/git", ...args],
    };
  }
  if (
    !repository ||
    !repoPattern.test(repository) ||
    /\/(?:\.|\.\.)$/.test(repository)
  )
    return;
  if (
    cwd !== undefined &&
    (!posix.isAbsolute(cwd) || cwd.includes("\0") || cwd.length > 4096)
  )
    return;
  if (kind === "git" && cwd === undefined) return;
  return {
    operation: kind,
    repository,
    cwd,
    argv: [kind === "gh" ? gh : "/usr/bin/git", ...args],
  };
}
