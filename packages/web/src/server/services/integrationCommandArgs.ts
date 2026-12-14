import { posix } from "node:path";

export type CommandKind = "gh" | "git" | "notion";
export type CommandRequest = {
  connectionId?: string;
  args?: string[];
  repository?: string;
  cwd?: string;
};

type Invocation =
  | { argv: string[]; operation: "api" | "pages" }
  | {
      argv: string[];
      operation: "gh" | "git";
      repository: string;
      cwd: string | undefined;
    };

const ntn = "/usr/local/bin/ntn";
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

export function commandInvocation(
  kind: CommandKind,
  input: CommandRequest,
): Invocation | undefined {
  const { args, repository, cwd } = input;
  if (
    !Array.isArray(args) ||
    args.length > (kind === "notion" ? 40 : 256) ||
    args.some(
      (arg) =>
        typeof arg !== "string" ||
        arg.includes("\0") ||
        arg.length > (kind === "notion" ? 8192 : 32768),
    )
  )
    return;
  if (kind === "notion") {
    if (
      Object.keys(input).some((key) => key !== "args" && key !== "connectionId")
    )
      return;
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
    argv: [kind === "gh" ? "/usr/bin/gh" : "/usr/bin/git", ...args],
  };
}
