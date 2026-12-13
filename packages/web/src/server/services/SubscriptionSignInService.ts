import { randomUUID } from "node:crypto";

import type {
  AuthEvent,
  AuthPrompt,
  LoginOptions,
  OAuthAuth,
  OAuthCredential,
  ProviderAuthInteraction,
} from "@earendil-works/pi-ai";
import { eq } from "drizzle-orm";

import {
  CONNECTIONS_PER_KIND_MAX,
  isOAuthConnectionKind,
  type ModelConnectionId,
  type OAuthConnectionKind,
  SIGN_IN_TIMEOUT_MS,
  signInRedirectSchema,
  type SignInFailureReason,
  type SubscriptionSignInEvent,
  type SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import type { Cradle } from "@/server/cradle";
import {
  modelConnectionTable,
  modelCatalogTable,
} from "@/server/database/models.schema";
import { oauthFor } from "@/server/models/builtinSuppliers";
import { newConnectionId } from "@/server/models/connectionProviders";
import { errorText, redact } from "@/server/models/errorText";
import { installationId } from "@/server/models/installationId";
import {
  countKind,
  isUniqueViolation,
  lockKind,
  nameTaken,
} from "@/server/services/ModelProvidersService";

const AGENT_NAME = "Agent Orchestrator";
const COPY_CODE_METHOD = "copy_code";
const CODEX_BROWSER_METHOD = "browser";
const CALLBACK_PORT_KIND: OAuthConnectionKind = "openai";
const PORT_IN_USE = /\bport \d+ is in use\b/i;

type FailedEvent = Extract<SubscriptionSignInEvent, { type: "failed" }>;

export type SignInAnswerResult = "accepted" | "notWaiting" | "invalid";

type PendingPrompt = {
  id: string;
  allowEmpty: boolean;
  redirect: ReturnType<typeof signInRedirectSchema>;
  options: ReadonlySet<string> | undefined;
  resolve: (value: string) => void;
};

type Flow = {
  id: string;
  kind: OAuthConnectionKind;
  controller: AbortController;
  prompt: PendingPrompt | undefined;
  push: (event: SubscriptionSignInEvent) => void;
  settled: Promise<void>;
};

type Target =
  | {
      mode: "create";
      kind: OAuthConnectionKind;
      name: string;
      capacityWeight: number;
    }
  | { mode: "replace"; kind: OAuthConnectionKind; id: ModelConnectionId };

class SignInFailure extends Error {
  constructor(readonly reason: SignInFailureReason) {
    super(reason);
  }
}

class Superseded extends Error {}

export class SubscriptionSignInService {
  readonly #flows = new Map<string, Flow>();
  #callbackOwner: Flow | undefined;
  #deviceId: Promise<string> | undefined;
  oauthFor: (kind: OAuthConnectionKind) => OAuthAuth = oauthFor;

  constructor(private deps: Cradle) {}

  answer(
    userId: string,
    flowId: string,
    promptId: string,
    value: string,
  ): SignInAnswerResult {
    const flow = this.#flows.get(userId);
    const prompt = flow?.prompt;
    if (flow?.id !== flowId || prompt?.id !== promptId) return "notWaiting";
    if (value === "" && !prompt.allowEmpty) return "invalid";
    if (prompt.redirect && !prompt.redirect.safeParse(value).success)
      return "invalid";
    if (prompt.options !== undefined && !prompt.options.has(value)) {
      return "invalid";
    }
    flow.prompt = undefined;
    prompt.resolve(value);
    flow.push({ type: "promptClosed", promptId });
    return "accepted";
  }

  async *run(
    userId: string,
    input: SubscriptionSignInInput,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<SubscriptionSignInEvent> {
    const checked = await this.#check(input);
    if (checked.type === "failed") {
      yield checked;
      return;
    }
    const target = checked.target;

    const previous = this.#flows.get(userId);
    previous?.controller.abort();

    let settle = () => {};
    const queue: SubscriptionSignInEvent[] = [];
    let wake: (() => void) | undefined;
    const flow: Flow = {
      id: randomUUID(),
      kind: target.kind,
      controller: new AbortController(),
      prompt: undefined,
      push: (event) => {
        queue.push(event);
        wake?.();
      },
      settled: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };
    this.#flows.set(userId, flow);
    const abort = AbortSignal.any([
      flow.controller.signal,
      AbortSignal.timeout(SIGN_IN_TIMEOUT_MS),
      ...(signal === undefined ? [] : [signal]),
    ]);

    let finished = false;
    void this.#login(userId, flow, target, previous, abort)
      .then(
        (id) => {
          flow.push({ type: "done", id });
        },
        (error: unknown) => {
          flow.push(failure(error, abort, target.kind));
        },
      )
      .finally(() => {
        if (this.#callbackOwner === flow) this.#callbackOwner = undefined;
        settle();
        finished = true;
        wake?.();
      });

    try {
      yield { type: "started", flowId: flow.id, kind: target.kind };
      for (;;) {
        const event = queue.shift();
        if (event !== undefined) {
          yield event;
          if (event.type === "done" || event.type === "failed") return;
          continue;
        }
        if (finished) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    } finally {
      flow.controller.abort();
      if (this.#flows.get(userId) === flow) this.#flows.delete(userId);
    }
  }

  async #login(
    userId: string,
    flow: Flow,
    target: Target,
    previous: Flow | undefined,
    abort: AbortSignal,
  ): Promise<ModelConnectionId> {
    const options: LoginOptions = { agentName: AGENT_NAME };
    const reserveCallback = async () => {
      if (
        this.#callbackOwner !== undefined &&
        this.#callbackOwner === previous
      ) {
        await Promise.race([previous.settled, aborted(abort)]);
      }
      abort.throwIfAborted();
      if (this.#callbackOwner !== undefined) throw new SignInFailure("busy");
      this.#callbackOwner = flow;
    };
    if (target.kind === CALLBACK_PORT_KIND) {
      await reserveCallback();
      const deviceId = await this.#installationId();
      options.getDeviceId = () => deviceId;
    }

    const interaction: ProviderAuthInteraction = {
      signal: abort,
      notify: (event) => {
        flow.push(toEvent(event));
      },
      prompt: async (prompt) => {
        const answer = await this.#prompt(flow, prompt, abort);
        if (
          target.kind === "openai-codex" &&
          prompt.type === "select" &&
          answer === CODEX_BROWSER_METHOD
        ) {
          await reserveCallback();
        }
        return answer;
      },
    };
    const credential = await this.oauthFor(target.kind).login(
      interaction,
      options,
    );
    abort.throwIfAborted();
    return this.#store(
      target,
      credential,
      () => !abort.aborted && this.#flows.get(userId) === flow,
    );
  }

  #installationId(): Promise<string> {
    this.#deviceId ??= installationId(this.deps.dataDir).catch(
      (error: unknown) => {
        this.#deviceId = undefined;
        throw error;
      },
    );
    return this.#deviceId;
  }

  async #check(
    input: SubscriptionSignInInput,
  ): Promise<FailedEvent | { type: "checked"; target: Target }> {
    const { database } = this.deps;
    if (input.mode === "replace") {
      const [row] = await database
        .select({ kind: modelConnectionTable.kind })
        .from(modelConnectionTable)
        .where(eq(modelConnectionTable.id, input.id));
      return row !== undefined && isOAuthConnectionKind(row.kind)
        ? {
            type: "checked",
            target: { mode: "replace", kind: row.kind, id: input.id },
          }
        : { type: "failed", reason: "notFound", detail: null };
    }
    const failed = await database.transaction(
      async (tx): Promise<FailedEvent | undefined> => {
        if (await nameTaken(tx, input.name, undefined)) {
          return { type: "failed", reason: "duplicateName", detail: null };
        }
        if ((await countKind(tx, input.kind)) >= CONNECTIONS_PER_KIND_MAX) {
          return { type: "failed", reason: "tooMany", detail: null };
        }
        return undefined;
      },
    );
    return (
      failed ?? {
        type: "checked",
        target: {
          mode: "create",
          kind: input.kind,
          name: input.name,
          capacityWeight: input.capacityWeight ?? 1,
        },
      }
    );
  }

  async #store(
    target: Target,
    credential: OAuthCredential,
    current: () => boolean,
  ): Promise<ModelConnectionId> {
    const { database, modelCredentials, modelProviders, modelQuota } =
      this.deps;
    let id: ModelConnectionId;
    if (target.mode === "replace") {
      id = target.id;
      const stored = await modelCredentials.replaceExisting(
        id,
        credential,
        current,
        async (tx) => {
          if (target.kind === "openai-codex" || target.kind === "anthropic")
            await modelQuota.resetAccount(tx, target.id);
          if (target.kind === "anthropic")
            await tx
              .delete(modelCatalogTable)
              .where(eq(modelCatalogTable.connectionId, target.id));
        },
      );
      if (!stored) {
        throw new SignInFailure(current() ? "notFound" : "cancelled");
      }
    } else {
      id = newConnectionId();
      const created = id;
      const failed = await database
        .transaction(async (tx) => {
          await lockKind(tx, target.kind);
          if (!current()) return new SignInFailure("cancelled");
          if (await nameTaken(tx, target.name, undefined)) {
            return new SignInFailure("duplicateName");
          }
          if ((await countKind(tx, target.kind)) >= CONNECTIONS_PER_KIND_MAX) {
            return new SignInFailure("tooMany");
          }
          await tx.insert(modelConnectionTable).values({
            id: created,
            kind: target.kind,
            name: target.name,
            capacityWeight: target.capacityWeight,
          });
          await modelCredentials.put(tx, created, credential);
          if (!current()) throw new Superseded();
          return undefined;
        })
        .catch((error: unknown) => {
          if (error instanceof Superseded) {
            return new SignInFailure("cancelled");
          }
          if (isUniqueViolation(error)) {
            return new SignInFailure("duplicateName");
          }
          throw error;
        });
      if (failed !== undefined) throw failed;
    }
    await modelProviders.reload();
    return id;
  }

  #prompt(flow: Flow, prompt: AuthPrompt, abort: AbortSignal): Promise<string> {
    if (prompt.type === "select" && flow.kind === "anthropic") {
      const choice = prompt.options.find(
        (option) => option.id === COPY_CODE_METHOD,
      );
      return choice === undefined
        ? Promise.reject(new Error("The copy-code sign-in is not available"))
        : Promise.resolve(choice.id);
    }

    const signals = AbortSignal.any(
      prompt.signal === undefined ? [abort] : [abort, prompt.signal],
    );
    const promptId = randomUUID();
    return new Promise<string>((resolve, reject) => {
      const pending: PendingPrompt = {
        id: promptId,
        allowEmpty: prompt.type === "text",
        redirect:
          prompt.type === "manual_code"
            ? signInRedirectSchema(flow.kind)
            : undefined,
        options:
          prompt.type === "select"
            ? new Set(prompt.options.map((option) => option.id))
            : undefined,
        resolve: (value) => {
          signals.removeEventListener("abort", cancel);
          resolve(value);
        },
      };
      function cancel() {
        if (flow.prompt === pending) {
          flow.prompt = undefined;
          flow.push({ type: "promptClosed", promptId });
        }
        reject(new Error("The sign-in step was cancelled"));
      }
      if (signals.aborted) {
        reject(new Error("The sign-in step was cancelled"));
        return;
      }
      signals.addEventListener("abort", cancel, { once: true });
      if (flow.prompt !== undefined) {
        const replaced = flow.prompt;
        flow.prompt = undefined;
        flow.push({ type: "promptClosed", promptId: replaced.id });
      }
      flow.prompt = pending;
      flow.push({
        type: "prompt",
        promptId,
        promptType: prompt.type === "manual_code" ? "manualCode" : prompt.type,
        message: prompt.message,
        placeholder:
          prompt.type === "select" ? null : (prompt.placeholder ?? null),
        options:
          prompt.type === "select"
            ? prompt.options.map((option) => ({
                id: option.id,
                label: option.label,
                description: option.description ?? null,
              }))
            : null,
        allowEmpty: pending.allowEmpty,
      });
    });
  }
}

function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else {
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
    }
  });
}

function toEvent(event: AuthEvent): SubscriptionSignInEvent {
  switch (event.type) {
    case "auth_url":
      return {
        type: "authUrl",
        url: event.url,
        instructions: event.instructions ?? null,
      };
    case "device_code":
      return {
        type: "deviceCode",
        userCode: event.userCode,
        verificationUri: event.verificationUri,
        expiresInSeconds: event.expiresInSeconds ?? null,
      };
    case "info":
      return {
        type: "info",
        message: event.message,
        links: (event.links ?? []).map((link) => ({
          url: link.url,
          label: link.label ?? null,
        })),
      };
    case "progress":
      return { type: "progress", message: event.message };
  }
}

function failure(
  error: unknown,
  abort: AbortSignal,
  kind: OAuthConnectionKind,
): FailedEvent {
  if (error instanceof SignInFailure) {
    return { type: "failed", reason: error.reason, detail: null };
  }
  if (abort.aborted) {
    return { type: "failed", reason: "cancelled", detail: null };
  }
  const text = errorText(error);
  if (kind === CALLBACK_PORT_KIND && PORT_IN_USE.test(text)) {
    return { type: "failed", reason: "busy", detail: null };
  }
  return {
    type: "failed",
    reason: "failed",
    detail: kind === "anthropic" ? redact(text, []) : null,
  };
}
