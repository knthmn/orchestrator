import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

import { type JSValueHandle, QuickJS } from "quickjs-wasi";

import {
  HANDLER_CPU_LIMIT_MS,
  HANDLER_FETCH_BODY_MAX_BYTES,
  HANDLER_FETCH_MAX,
  HANDLER_MEMORY_LIMIT_BYTES,
  HANDLER_MESSAGES_MAX,
  HANDLER_WALL_LIMIT_MS,
  TRIGGER_MESSAGE_MAX_LENGTH,
  TRIGGER_STATE_MAX_BYTES,
  type TriggerLogEntry,
  type TriggerResponse,
  WEBHOOK_RESPONSE_BODY_MAX_BYTES,
} from "@/definitions/trigger.defn";
import { publicFetch } from "@/server/triggers/hosts";

const HANDLER_REDIRECT_MAX = 5;
const LOG_MAX = 200;
const LOG_LINE_MAX = 1000;
const LOG_URL_MAX = 2000;
const ERROR_MAX_LENGTH = 1000;
const RESULT_MAX_CHARS = 16 * 1024 * 1024;
const TOOL_OWNED_MAX = 100;
const EXTENSIONS = ["crypto", "encoding", "url", "headers"] as const;
const CPU_MESSAGE = `The handler used more than ${String(HANDLER_CPU_LIMIT_MS)} ms of CPU time.`;
const WALL_MESSAGE = `The handler ran longer than ${String(HANDLER_WALL_LIMIT_MS / 1000)} seconds.`;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const PRELUDE = `
(() => {
  const hostFetch = globalThis.__hostFetch;
  const hostLog = globalThis.__hostLog;
  const hostRecord = globalThis.__hostRecord;
  delete globalThis.__hostFetch;
  delete globalThis.__hostLog;
  delete globalThis.__hostRecord;
  globalThis.__withRecord = (context) => hostRecord === undefined
    ? context
    : { ...context, record: (details) => hostRecord(JSON.stringify(details)) };
  const show = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.name + ": " + value.message;
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  };
  const log = (...values) => hostLog(values.map(show).join(" "));
  globalThis.console = Object.freeze({ log, info: log, warn: log, error: log, debug: log });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input?.url ?? input);
    const headers = [...new Headers(init.headers ?? {})];
    let body = init.body ?? null;
    if (typeof body === "string") body = new TextEncoder().encode(body);
    else if (body instanceof ArrayBuffer) body = new Uint8Array(body);
    else if (body instanceof URLSearchParams) body = new TextEncoder().encode(body.toString());
    else if (body !== null && !(body instanceof Uint8Array)) {
      throw new TypeError("fetch body must be a string, URLSearchParams, Uint8Array or ArrayBuffer.");
    }
    const method = String(init.method ?? "GET").toUpperCase();
    const response = await hostFetch({ url, method, headers, bestEffort: init.bestEffort === true }, body);
    const bytes = response.body;
    const text = () => new TextDecoder().decode(bytes);
    return Object.freeze({
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      statusText: response.statusText,
      url: response.url,
      redirected: response.redirected,
      headers: new Headers(response.headers),
      text: async () => text(),
      json: async () => JSON.parse(text()),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      bytes: async () => bytes,
    });
  };
})();
globalThis.__triggerCall = (handle, event, body, trigger) => {
  if (event.type === "webhook") {
    const meta = event.request;
    const decode = () => new TextDecoder().decode(body);
    event = Object.freeze({
      ...event,
      request: Object.freeze({
        id: meta.id,
        method: meta.method,
        query: new URLSearchParams(meta.query),
        headers: new Headers(meta.headers),
        body,
        text: decode,
        json: () => JSON.parse(decode()),
      }),
    });
  }
  return Promise.resolve().then(() => handle(event, __withRecord(trigger)));
};
globalThis.__toolCall = (fn, args, context) => {
  const owned = [];
  const ctx = Object.freeze({
    credential: context.credential,
    config: Object.freeze(Object.fromEntries(Object.entries(context.config).map(([name, rows]) => [
      name,
      Object.freeze(rows.map((row) => Object.freeze({ ...row }))),
    ]))),
    sender: Object.freeze({
      ...context.sender,
      ...(context.sender.actingFor ? { actingFor: Object.freeze({ ...context.sender.actingFor }) } : {}),
    }),
    own: (ref) => {
      if (typeof ref === "number" && Number.isFinite(ref)) ref = String(ref);
      if (typeof ref !== "string" || ref.trim() === "") {
        throw new TypeError("ctx.own takes a non-empty string or number.");
      }
      owned.push(ref);
    },
  });
  return Promise.resolve()
    .then(() => fn(args, ctx))
    .then((result) => ({ result: result === undefined ? null : result, owned }));
};
globalThis.__configCall = (fn, input, context) =>
  Promise.resolve().then(() => fn(input, Object.freeze({ credential: context.credential })));
globalThis.__ciCall = (fn, target, context) =>
  Promise.resolve().then(() => fn(Object.freeze({ ...target }), Object.freeze({
    credential: context.credential,
    config: Object.freeze(Object.fromEntries(Object.entries(context.config).map(([name, rows]) => [
      name,
      Object.freeze(rows.map((row) => Object.freeze({ ...row }))),
    ]))),
  })));
globalThis.__triggerResult = (() => {
  const stringify = JSON.stringify;
  return (value) => (value === undefined ? "null" : stringify(value) ?? "null");
})();
`;

export type HandlerRequest = {
  id: string;
  method: string;
  query: string;
  headers: [string, string][];
  body: Uint8Array;
};

export type HandlerEvent =
  | { type: "schedule"; time: string; scheduledFor: string }
  | { type: "webhook"; time: string; request: HandlerRequest };

export type HandlerTrigger = {
  name: string;
  targets: string[];
  state: unknown;
  secrets: Record<string, string>;
  signingSecret?: string | undefined;
};

export type HandlerResponse = TriggerResponse;

export const RESERVED_RESPONSE_HEADERS = [
  "set-cookie",
  "clear-site-data",
  "location",
  "refresh",
  "content-security-policy",
  "x-content-type-options",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "trailer",
  "te",
] as const;

export type HandlerMessage = { to?: string; text: string };

export type HandlerOutcome =
  | {
      type: "ok";
      messages: HandlerMessage[];
      state: { value: unknown } | undefined;
      response: HandlerResponse | null;
      log: TriggerLogEntry[];
    }
  | { type: "error"; message: string; log: TriggerLogEntry[] };

export type HandlerOptions = {
  allowedHosts: readonly string[];
  fetch?: typeof globalThis.fetch | undefined;
  redact?: ((text: string) => string) | undefined;
  onRecord?: ((details: unknown) => void) | undefined;
};

type Modules = {
  wasm: WebAssembly.Module;
  extensions: { name: string; wasm: WebAssembly.Module }[];
};

let modules: Promise<Modules> | undefined;

function loadModules(): Promise<Modules> {
  modules ??= (async () => {
    const require = createRequire(import.meta.url);
    const compile = async (specifier: string) =>
      WebAssembly.compile(await readFile(require.resolve(specifier)));
    const [wasm, ...extensions] = await Promise.all([
      compile("quickjs-wasi/quickjs.wasm"),
      ...EXTENSIONS.map((name) => compile(`quickjs-wasi/${name}.so`)),
    ]);
    return {
      wasm: wasm,
      extensions: EXTENSIONS.map((name, index) => ({
        name,
        wasm: extensions[index] as WebAssembly.Module,
      })),
    };
  })().catch((error: unknown) => {
    modules = undefined;
    throw error;
  });
  return modules;
}

export class HandlerError extends Error {}

class Budget {
  readonly wallDeadline = Date.now() + HANDLER_WALL_LIMIT_MS;
  #cpuUsed = 0;
  #sliceStart: number | undefined;
  reason: "cpu" | "wall" | undefined;

  interrupted = (): boolean => {
    const now = Date.now();
    if (now > this.wallDeadline) {
      this.reason = "wall";
      return true;
    }
    if (
      this.#sliceStart !== undefined &&
      this.#cpuUsed + (now - this.#sliceStart) > HANDLER_CPU_LIMIT_MS
    ) {
      this.reason = "cpu";
      return true;
    }
    return false;
  };

  run<T>(work: () => T): T {
    if (this.#sliceStart !== undefined) return work();
    this.#sliceStart = Date.now();
    try {
      return work();
    } finally {
      this.#cpuUsed += Date.now() - this.#sliceStart;
      this.#sliceStart = undefined;
    }
  }
}

export async function checkHandler(
  source: string,
): Promise<string | undefined> {
  return checkFunction(source, "handle", "handle(event, trigger)");
}

async function checkFunction(
  source: string,
  name: string,
  signature: string,
): Promise<string | undefined> {
  const outcome = await withVm({ allowedHosts: [] }, (vm, budget) => {
    budget.run(() => loadFunction(vm, source, name, signature)).dispose();
    return Promise.resolve(undefined);
  });
  return outcome.type === "error" ? outcome.message : undefined;
}

type CallOutcome<T> =
  | { type: "ok"; value: T; log: TriggerLogEntry[] }
  | { type: "error"; message: string; log: TriggerLogEntry[] };

export async function runHandler(
  source: string,
  event: HandlerEvent,
  trigger: HandlerTrigger,
  options: HandlerOptions,
): Promise<HandlerOutcome> {
  const outcome = await callHandle(
    source,
    event,
    {
      name: trigger.name,
      targets: trigger.targets,
      state: trigger.state ?? null,
      secrets: trigger.secrets,
      ...(trigger.signingSecret === undefined
        ? {}
        : { signingSecret: trigger.signingSecret }),
    },
    "handle(event, trigger)",
    options,
    parseResult,
  );
  return outcome.type === "ok"
    ? { type: "ok", ...outcome.value, log: outcome.log }
    : outcome;
}

export function callHandle<T>(
  source: string,
  event: HandlerEvent,
  context: Record<string, unknown>,
  signature: string,
  options: HandlerOptions,
  parse: (value: unknown) => T,
): Promise<CallOutcome<T>> {
  return callGuest(
    source,
    "handle",
    signature,
    "__triggerCall",
    (vm) => [
      vm.hostToHandle(
        event.type === "webhook"
          ? {
              ...event,
              request: {
                id: event.request.id,
                method: event.request.method,
                query: event.request.query,
                headers: event.request.headers,
              },
            }
          : event,
      ),
      event.type === "webhook"
        ? vm.newUint8Array(event.request.body)
        : vm.undefined,
      vm.hostToHandle(context),
    ],
    options,
    parse,
  );
}

type ToolContext = {
  credential: string;
  config: Record<string, Record<string, string>[]>;
  sender: { name: string; localName?: string; actingFor?: { name: string } };
};

export function callTool(
  source: string,
  args: unknown,
  context: ToolContext,
  options: HandlerOptions,
): Promise<CallOutcome<{ result: unknown; owned: string[] }>> {
  return callGuest(
    source,
    "call",
    "call(args, ctx)",
    "__toolCall",
    (vm) => [vm.hostToHandle(args), vm.hostToHandle(context)],
    options,
    parseToolResult,
  );
}

export function callConfig<T>(
  source: string,
  input: unknown,
  credential: string,
  options: HandlerOptions,
  parse: (value: unknown) => T,
): Promise<CallOutcome<T>> {
  return callGuest(
    source,
    "resolve",
    "resolve(config, ctx)",
    "__configCall",
    (vm) => [vm.hostToHandle(input), vm.hostToHandle({ credential })],
    options,
    parse,
  );
}

export function callLookup(
  source: string,
  user: unknown,
  context: Omit<ToolContext, "sender">,
  options: HandlerOptions,
): Promise<CallOutcome<{ result: unknown; owned: string[] }>> {
  return callGuest(
    source,
    "lookup",
    "lookup(user, ctx)",
    "__toolCall",
    (vm) => [
      vm.hostToHandle(user),
      vm.hostToHandle({ ...context, sender: { name: "" } }),
    ],
    options,
    parseToolResult,
  );
}

export function callCiRefresh<T>(
  source: string,
  target: { objectRef: string; sha: string | null },
  context: Pick<ToolContext, "credential" | "config">,
  options: HandlerOptions,
  parse: (value: unknown) => T,
): Promise<CallOutcome<T>> {
  return callGuest(
    source,
    "refresh",
    "refresh(target, ctx)",
    "__ciCall",
    (vm) => [vm.hostToHandle(target), vm.hostToHandle(context)],
    options,
    parse,
  );
}

export function callAccount(
  source: string,
  context: Omit<ToolContext, "sender">,
  options: HandlerOptions,
): Promise<CallOutcome<{ result: unknown; owned: string[] }>> {
  return callGuest(
    source,
    "account",
    "account(input, ctx)",
    "__toolCall",
    (vm) => [vm.null, vm.hostToHandle({ ...context, sender: { name: "" } })],
    options,
    parseToolResult,
  );
}

function parseToolResult(value: unknown): {
  result: unknown;
  owned: string[];
} {
  const { result, owned } = value as { result: unknown; owned: unknown };
  if (
    !Array.isArray(owned) ||
    !owned.every((ref): ref is string => typeof ref === "string")
  ) {
    throw new HandlerError("ctx.own got an invalid reference.");
  }
  if (owned.length > TOOL_OWNED_MAX) {
    throw new HandlerError(
      `A call can own at most ${String(TOOL_OWNED_MAX)} objects.`,
    );
  }
  return { result, owned: [...new Set(owned.map((ref) => ref.trim()))] };
}

function callGuest<T>(
  source: string,
  name: string,
  signature: string,
  caller: "__triggerCall" | "__toolCall" | "__configCall" | "__ciCall",
  makeArgs: (vm: QuickJS) => JSValueHandle[],
  options: HandlerOptions,
  parse: (value: unknown) => T,
): Promise<CallOutcome<T>> {
  return withVm(options, async (vm, budget, context) => {
    const handles: JSValueHandle[] = [];
    const keep = (handle: JSValueHandle) => {
      handles.push(handle);
      return handle;
    };
    try {
      const serialize = keep(vm.global.getProp("__triggerResult"));
      const fn = keep(
        budget.run(() => loadFunction(vm, source, name, signature)),
      );
      const call = keep(vm.global.getProp(caller));
      const args = makeArgs(vm).map(keep);
      const promise = keep(
        budget.run(() => vm.callFunction(call, vm.undefined, fn, ...args)),
      );
      const result = keep(await settle(vm, budget, promise, context.pending));
      const json = keep(
        budget.run(() => vm.callFunction(serialize, vm.undefined, result)),
      );
      if (vm.typeof(json) !== "string") {
        throw new HandlerError(`The result of ${name} cannot be read.`);
      }
      const text = budget.run(() => json.toString());
      if (text.length > RESULT_MAX_CHARS) {
        throw new HandlerError(
          `The result of ${name} is larger than ${String(RESULT_MAX_CHARS / 1024 / 1024)} MB.`,
        );
      }
      return parse(JSON.parse(text) as unknown);
    } finally {
      for (const handle of handles) handle.dispose();
    }
  });
}

type Pending = { done: Promise<void> };

type VmContext = {
  log: TriggerLogEntry[];
  pending: Set<Pending>;
  abort: AbortController;
};

async function withVm<T>(
  options: HandlerOptions,
  run: (vm: QuickJS, budget: Budget, context: VmContext) => Promise<T>,
): Promise<CallOutcome<T>> {
  const context: VmContext = {
    log: [],
    pending: new Set(),
    abort: new AbortController(),
  };
  let budget: Budget | undefined;
  let vm: QuickJS | undefined;
  const redact = options.redact ?? ((text: string) => text);
  try {
    const { wasm, extensions } = await loadModules();
    budget = new Budget();
    const current = budget;
    vm = await QuickJS.create({
      wasm,
      extensions,
      memoryLimit: HANDLER_MEMORY_LIMIT_BYTES,
      interruptHandler: current.interrupted,
    });
    installHost(vm, current, options, context);
    current.run(() => vm?.evalCode(PRELUDE, "prelude.js").dispose());
    const value = await run(vm, current, context);
    return { type: "ok", value, log: context.log };
  } catch (error) {
    return {
      type: "error",
      message: cut(redact(describeError(error, budget)), ERROR_MAX_LENGTH),
      log: context.log,
    };
  } finally {
    context.abort.abort();
    vm?.dispose();
  }
}

function installHost(
  vm: QuickJS,
  budget: Budget,
  options: HandlerOptions,
  context: VmContext,
) {
  const redact = options.redact ?? ((text: string) => text);
  const allowed = new Set(
    options.allowedHosts.map((host) => host.toLowerCase()),
  );
  const doFetch = options.fetch ?? publicFetch;
  let fetches = 0;
  let refused = false;
  const push = (entry: TriggerLogEntry) => {
    if (context.log.length < LOG_MAX) context.log.push(entry);
  };

  {
    const hostLog = vm.newFunction("__hostLog", (...args) => {
      push({
        type: "console",
        text: cut(redact(args[0]?.toString() ?? ""), LOG_LINE_MAX),
      });
      return vm.undefined;
    });
    vm.setProp(vm.global, "__hostLog", hostLog);
    hostLog.dispose();
  }

  const { onRecord } = options;
  if (onRecord !== undefined) {
    const hostRecord = vm.newFunction("__hostRecord", (...args) => {
      onRecord(JSON.parse(args[0]?.toString() ?? "null"));
      return vm.undefined;
    });
    vm.setProp(vm.global, "__hostRecord", hostRecord);
    hostRecord.dispose();
  }

  const hostFetch = vm.newFunction("__hostFetch", (...args) => {
    if (fetches >= HANDLER_FETCH_MAX) {
      const limited = vm.newPromise();
      const message = `A run can fetch at most ${String(HANDLER_FETCH_MAX)} times.`;
      if (!refused) {
        refused = true;
        push({
          type: "fetch",
          method: "",
          url: "",
          durationMs: 0,
          error: message,
        });
      }
      const error = vm.newError(message);
      limited.reject(error);
      error.dispose();
      return limited.handle;
    }
    fetches += 1;
    const meta = vm.dump(args[0] as JSValueHandle) as {
      url: string;
      method: string;
      headers: [string, string][];
      bestEffort: boolean;
    };
    const rawBody = args[1] === undefined ? null : vm.dump(args[1]);
    const body = rawBody instanceof Uint8Array ? rawBody : null;
    const deferred = vm.newPromise();
    const started = Date.now();
    const entry: Extract<TriggerLogEntry, { type: "fetch" }> = {
      type: "fetch",
      method: cut(redact(meta.method), LOG_LINE_MAX),
      url: cut(redact(meta.url), LOG_URL_MAX),
      durationMs: 0,
    };
    push(entry);
    const remaining = Math.min(1500, budget.wallDeadline - started - 500);
    const signal = meta.bestEffort
      ? AbortSignal.any([
          context.abort.signal,
          remaining <= 0 ? AbortSignal.abort() : AbortSignal.timeout(remaining),
        ])
      : context.abort.signal;
    const work = fetchAllowed(
      doFetch,
      allowed,
      meta,
      body,
      signal,
      meta.bestEffort ? 256 * 1024 : HANDLER_FETCH_BODY_MAX_BYTES,
    );
    const pending: Pending = {
      done: work.then(
        (response) => {
          entry.status = response.status;
          entry.durationMs = Date.now() - started;
          if (context.abort.signal.aborted) return;
          const value = vm.hostToHandle(response);
          budget.run(() => {
            deferred.resolve(value);
          });
          value.dispose();
        },
        (error: unknown) => {
          entry.error = cut(redact(errorText(error)), LOG_LINE_MAX);
          entry.durationMs = Date.now() - started;
          if (context.abort.signal.aborted) return;
          const value = vm.newError(entry.error);
          budget.run(() => {
            deferred.reject(value);
          });
          value.dispose();
        },
      ),
    };
    context.pending.add(pending);
    void pending.done.finally(() => context.pending.delete(pending));
    return deferred.handle;
  });
  vm.setProp(vm.global, "__hostFetch", hostFetch);
  hostFetch.dispose();
}

async function fetchAllowed(
  doFetch: typeof globalThis.fetch,
  allowed: Set<string>,
  meta: { url: string; method: string; headers: [string, string][] },
  body: Uint8Array | null,
  signal: AbortSignal,
  byteLimit: number,
) {
  signal.throwIfAborted();
  let url = checkUrl(meta.url, allowed);
  let method = meta.method;
  let headers = meta.headers;
  let requestBody: Uint8Array | null = body;
  for (let redirects = 0; ; redirects++) {
    const response = await doFetch(url, {
      method,
      headers,
      body: requestBody as BodyInit | null,
      redirect: "manual",
      signal,
    });
    const location = response.headers.get("location");
    if (REDIRECT_STATUSES.has(response.status) && location !== null) {
      await response.body?.cancel();
      if (redirects >= HANDLER_REDIRECT_MAX) {
        throw new HandlerError(
          `fetch followed more than ${String(HANDLER_REDIRECT_MAX)} redirects.`,
        );
      }
      const next = checkUrl(new URL(location, url).href, allowed);
      if (next.port !== url.port)
        headers = headers.filter(
          ([name]) => name.toLowerCase() !== "authorization",
        );
      url = next;
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          method === "POST")
      ) {
        method = "GET";
        requestBody = null;
      }
      continue;
    }
    return {
      status: response.status,
      statusText: response.statusText,
      url: url.href,
      redirected: redirects > 0,
      headers: [...response.headers],
      body: await readLimited(response, byteLimit),
    };
  }
}

function checkUrl(value: string, allowed: Set<string>): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HandlerError(`fetch got an invalid URL: ${value}`);
  }
  if (url.protocol !== "https:") {
    throw new HandlerError(`fetch allows only https URLs, not ${url.protocol}`);
  }
  if (!allowed.has(url.hostname.toLowerCase())) {
    throw new HandlerError(
      `fetch to ${url.hostname} is not allowed. Add the host to the trigger's approved hosts.`,
    );
  }
  return url;
}

async function readLimited(
  response: Response,
  byteLimit: number,
): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > byteLimit) {
      await reader.cancel();
      throw new HandlerError(
        `The response body is larger than ${String(byteLimit / 1024)} KB.`,
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function loadFunction(
  vm: QuickJS,
  source: string,
  name: string,
  signature: string,
): JSValueHandle {
  vm.evalCode(source, "handler.js").dispose();
  const fn = vm.global.getProp(name);
  if (vm.typeof(fn) !== "function") {
    fn.dispose();
    throw new HandlerError(
      `The handler must define a function named ${signature}.`,
    );
  }
  return fn;
}

async function settle(
  vm: QuickJS,
  budget: Budget,
  promise: JSValueHandle,
  context: Set<Pending>,
): Promise<JSValueHandle> {
  for (;;) {
    const ran = budget.run(() => vm.executePendingJobs());
    if (promise.promiseState !== 0) break;
    if (ran > 0) continue;
    if (context.size === 0) break;
    const remaining = budget.wallDeadline - Date.now();
    if (remaining <= 0) {
      budget.reason = "wall";
      throw new HandlerError(WALL_MESSAGE);
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.race([...context].map((item) => item.done)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, remaining);
      }),
    ]);
    clearTimeout(timer);
  }
  if (promise.promiseState === 0) {
    throw new HandlerError(
      "handle did not finish: it waits for something that never happens.",
    );
  }
  const result = await vm.resolvePromise(promise);
  if ("error" in result) {
    const message = formatGuestError(
      budget.run(() => vm.dump(result.error)),
      budget,
    );
    result.error.dispose();
    throw new HandlerError(message);
  }
  return result.value;
}

function parseResult(value: unknown): {
  messages: HandlerMessage[];
  state: { value: unknown } | undefined;
  response: HandlerResponse | null;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HandlerError(
      "handle must return an object like { messages: [{ text: '…' }], state: {…} }.",
    );
  }
  const raw = "messages" in value ? value.messages : [];
  if (!Array.isArray(raw)) {
    throw new HandlerError("messages must be an array.");
  }
  if (raw.length > HANDLER_MESSAGES_MAX) {
    throw new HandlerError(
      `handle can return at most ${String(HANDLER_MESSAGES_MAX)} messages.`,
    );
  }
  const messages = raw.map((item: unknown, index): HandlerMessage => {
    if (typeof item !== "object" || item === null) {
      throw new HandlerError(`messages[${String(index)}] must be an object.`);
    }
    const text = "text" in item ? item.text : undefined;
    const to = "to" in item ? item.to : undefined;
    if (typeof text !== "string" || text.trim() === "") {
      throw new HandlerError(
        `messages[${String(index)}].text must be a non-empty string.`,
      );
    }
    if (text.length > TRIGGER_MESSAGE_MAX_LENGTH) {
      throw new HandlerError(
        `messages[${String(index)}].text must be at most ${String(TRIGGER_MESSAGE_MAX_LENGTH)} characters.`,
      );
    }
    if (to !== undefined && to !== null && typeof to !== "string") {
      throw new HandlerError(
        `messages[${String(index)}].to must be an agent address.`,
      );
    }
    return typeof to === "string" ? { to, text } : { text };
  });
  return { messages, ...parseStateAndResponse(value) };
}

export function parseStateAndResponse(value: object): {
  state: { value: unknown } | undefined;
  response: HandlerResponse | null;
} {
  const response = parseResponse(
    "response" in value ? value.response : undefined,
  );
  if (!("state" in value) || value.state === undefined) {
    return { state: undefined, response };
  }
  const encoded = JSON.stringify(value.state);
  if (new TextEncoder().encode(encoded).byteLength > TRIGGER_STATE_MAX_BYTES) {
    throw new HandlerError(
      `state must be at most ${String(TRIGGER_STATE_MAX_BYTES / 1024)} KB as JSON.`,
    );
  }
  return { state: { value: JSON.parse(encoded) as unknown }, response };
}
function parseResponse(value: unknown): HandlerResponse | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") {
    throw new HandlerError(
      "response must be an object like { status: 200, headers: { 'content-type': 'text/plain' }, body: '…' }.",
    );
  }
  const status = "status" in value ? value.status : 200;
  if (
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 200 ||
    status > 599
  ) {
    throw new HandlerError(
      "response.status must be an integer from 200 to 599.",
    );
  }
  const body = "body" in value ? value.body : "";
  if (typeof body !== "string") {
    throw new HandlerError("response.body must be a string.");
  }
  if (
    new TextEncoder().encode(body).byteLength > WEBHOOK_RESPONSE_BODY_MAX_BYTES
  ) {
    throw new HandlerError(
      `response.body must be at most ${String(WEBHOOK_RESPONSE_BODY_MAX_BYTES / 1024 / 1024)} MB.`,
    );
  }
  return {
    status,
    headers: parseResponseHeaders(
      "headers" in value ? value.headers : undefined,
    ),
    body,
  };
}

function parseResponseHeaders(value: unknown): [string, string][] {
  if (value === undefined || value === null) return [];
  const entries = Array.isArray(value)
    ? value
    : typeof value === "object"
      ? Object.entries(value)
      : undefined;
  if (
    entries === undefined ||
    !entries.every(
      (entry): entry is [string, string] =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "string",
    )
  ) {
    throw new HandlerError(
      "response.headers must be an object of strings or an array of [name, value] pairs.",
    );
  }
  let headers: Headers;
  try {
    headers = new Headers(entries);
  } catch {
    throw new HandlerError("response.headers has an invalid name or value.");
  }
  const reserved = [...headers.keys()].find((name) =>
    (RESERVED_RESPONSE_HEADERS as readonly string[]).includes(name),
  );
  if (reserved !== undefined) {
    throw new HandlerError(
      `response.headers cannot set ${reserved}: the server sets it.`,
    );
  }
  return [...headers];
}

function describeError(error: unknown, budget: Budget | undefined): string {
  let message: string;
  if (budget?.reason === "cpu") message = CPU_MESSAGE;
  else if (budget?.reason === "wall") message = WALL_MESSAGE;
  else if (error instanceof HandlerError) message = error.message;
  else message = errorText(error);
  return message;
}

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function errorText(error: unknown): string {
  if (error instanceof HandlerError) return error.message;
  if (error instanceof Error) {
    if (error.name === "AbortError") return "The request was stopped.";
    const cause =
      error.cause instanceof Error ? `: ${error.cause.message}` : "";
    return `${error.name}: ${error.message}${cause}`;
  }
  return String(error);
}

function formatGuestError(value: unknown, budget: Budget): string {
  if (budget.reason === "cpu") return CPU_MESSAGE;
  if (budget.reason === "wall") return WALL_MESSAGE;
  if (typeof value === "object" && value !== null) {
    const name = "name" in value ? String(value.name) : "Error";
    const message = "message" in value ? String(value.message) : "";
    if (message === "interrupted") return CPU_MESSAGE;
    return `${name}: ${message}`;
  }
  return String(value);
}
