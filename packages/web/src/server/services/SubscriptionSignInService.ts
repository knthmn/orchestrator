import { randomUUID } from "node:crypto";

import type {
  AuthEvent,
  AuthPrompt,
  OAuthAuth,
  OAuthCredential,
  ProviderAuthInteraction,
} from "@earendil-works/pi-ai";
import { eq } from "drizzle-orm";

import {
  CONNECTIONS_PER_KIND_MAX,
  SIGN_IN_TIMEOUT_MS,
  type ModelConnectionId,
  type SubscriptionSignInEvent,
  type SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import type { Cradle } from "@/server/cradle";
import { modelConnectionTable } from "@/server/database/models.schema";
import { newConnectionId } from "@/server/models/connectionProviders";
import { errorText, redact } from "@/server/models/errorText";
import {
  countKind,
  isUniqueViolation,
  nameTaken,
} from "@/server/services/ModelProvidersService";
import { anthropicSubscriptionOAuth } from "@/server/vendor/pi-claude-code/factory";

const AGENT_NAME = "Agent Orchestrator";
const COPY_CODE_METHOD = "copy_code";

type FailedEvent = Extract<SubscriptionSignInEvent, { type: "failed" }>;

type Flow = {
  id: string;
  controller: AbortController;
  answer: ((code: string) => void) | undefined;
};

class SignInFailure extends Error {
  constructor(readonly reason: FailedEvent["reason"]) {
    super(reason);
  }
}

export class SubscriptionSignInService {
  readonly #flows = new Map<string, Flow>();
  oauthFor: () => OAuthAuth = anthropicSubscriptionOAuth;

  constructor(private deps: Cradle) {}

  answer(userId: string, flowId: string, code: string): boolean {
    const flow = this.#flows.get(userId);
    if (flow?.id !== flowId || flow.answer === undefined) return false;
    flow.answer(code);
    flow.answer = undefined;
    return true;
  }

  async *run(
    userId: string,
    input: SubscriptionSignInInput,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<SubscriptionSignInEvent> {
    const checked = await this.#check(input);
    if (checked !== undefined) {
      yield checked;
      return;
    }

    this.#flows.get(userId)?.controller.abort();
    const flow: Flow = {
      id: randomUUID(),
      controller: new AbortController(),
      answer: undefined,
    };
    this.#flows.set(userId, flow);
    const abort = AbortSignal.any([
      flow.controller.signal,
      AbortSignal.timeout(SIGN_IN_TIMEOUT_MS),
      ...(signal === undefined ? [] : [signal]),
    ]);

    const queue: SubscriptionSignInEvent[] = [];
    let wake: (() => void) | undefined;
    const push = (event: SubscriptionSignInEvent) => {
      queue.push(event);
      wake?.();
    };

    const interaction: ProviderAuthInteraction = {
      signal: abort,
      notify: (event) => {
        const mapped = toEvent(event);
        if (mapped !== undefined) push(mapped);
      },
      prompt: (prompt) => this.#prompt(flow, prompt, abort, push),
    };

    let finished = false;
    void this.oauthFor()
      .login(interaction, { agentName: AGENT_NAME })
      .then((credential) => {
        abort.throwIfAborted();
        return this.#store(input, credential);
      })
      .then(
        (id) => {
          push({ type: "done", id });
        },
        (error: unknown) => {
          push(failure(error, abort));
        },
      )
      .finally(() => {
        finished = true;
        wake?.();
      });

    try {
      yield { type: "started", flowId: flow.id };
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

  async #check(
    input: SubscriptionSignInInput,
  ): Promise<FailedEvent | undefined> {
    const { database } = this.deps;
    if (input.mode === "replace") {
      const [row] = await database
        .select({ kind: modelConnectionTable.kind })
        .from(modelConnectionTable)
        .where(eq(modelConnectionTable.id, input.id));
      return row?.kind === "anthropic"
        ? undefined
        : { type: "failed", reason: "notFound", detail: null };
    }
    return database.transaction(async (tx) => {
      if (await nameTaken(tx, input.name, undefined)) {
        return { type: "failed", reason: "duplicateName", detail: null };
      }
      if ((await countKind(tx, "anthropic")) >= CONNECTIONS_PER_KIND_MAX) {
        return { type: "failed", reason: "tooMany", detail: null };
      }
      return undefined;
    });
  }

  async #store(
    input: SubscriptionSignInInput,
    credential: OAuthCredential,
  ): Promise<ModelConnectionId> {
    const { database, modelCredentials, modelProviders } = this.deps;
    let id: ModelConnectionId;
    if (input.mode === "replace") {
      id = input.id;
      try {
        await modelCredentials.modify(id, () => Promise.resolve(credential));
      } catch {
        throw new SignInFailure("notFound");
      }
    } else {
      id = newConnectionId();
      const created = id;
      const failed = await database
        .transaction(async (tx) => {
          if (await nameTaken(tx, input.name, undefined)) {
            return new SignInFailure("duplicateName");
          }
          if ((await countKind(tx, "anthropic")) >= CONNECTIONS_PER_KIND_MAX) {
            return new SignInFailure("tooMany");
          }
          await tx
            .insert(modelConnectionTable)
            .values({ id: created, kind: "anthropic", name: input.name });
          await modelCredentials.put(tx, created, credential);
          return undefined;
        })
        .catch((error: unknown) => {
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

  #prompt(
    flow: Flow,
    prompt: AuthPrompt,
    abort: AbortSignal,
    push: (event: SubscriptionSignInEvent) => void,
  ): Promise<string> {
    if (prompt.type === "select") {
      const choice = prompt.options.find(
        (option) => option.id === COPY_CODE_METHOD,
      );
      return choice === undefined
        ? Promise.reject(new Error("The copy-code sign-in is not available"))
        : Promise.resolve(choice.id);
    }
    if (prompt.type !== "manual_code") {
      return Promise.reject(new Error("This sign-in step is not supported"));
    }

    const signals = AbortSignal.any(
      prompt.signal === undefined ? [abort] : [abort, prompt.signal],
    );
    return new Promise<string>((resolve, reject) => {
      const answer = (code: string) => {
        signals.removeEventListener("abort", cancel);
        resolve(code);
      };
      function cancel() {
        if (flow.answer === answer) flow.answer = undefined;
        reject(new Error("The sign-in was cancelled"));
      }
      if (signals.aborted) {
        cancel();
        return;
      }
      signals.addEventListener("abort", cancel, { once: true });
      flow.answer = answer;
      push({ type: "codeRequested" });
    });
  }
}

function toEvent(event: AuthEvent): SubscriptionSignInEvent | undefined {
  switch (event.type) {
    case "auth_url":
      return { type: "authUrl", url: event.url };
    case "progress":
      return { type: "progress" };
    case "device_code":
    case "info":
      return undefined;
  }
}

function failure(error: unknown, abort: AbortSignal): FailedEvent {
  if (error instanceof SignInFailure) {
    return { type: "failed", reason: error.reason, detail: null };
  }
  if (abort.aborted)
    return { type: "failed", reason: "cancelled", detail: null };
  return {
    type: "failed",
    reason: "failed",
    detail: redact(errorText(error), []),
  };
}
