import { createHash, timingSafeEqual } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

export const MINT_REFRESH_BEFORE_MS = 5 * 60 * 1000;
export const MINT_FAILURE_RETRY_MS = 60 * 1000;

export type MintedAccount = { id: number; login: string };

export type Minted = {
  token: string;
  expiresAt: Date;
  account?: MintedAccount | undefined;
  routingKey?: string | undefined;
};

export type MintedType = {
  name: string;
  routingKey(value: string): string | undefined;
  mint(
    value: string,
    fetch: typeof globalThis.fetch,
    previous: Minted | undefined,
  ): Promise<Result<Minted | null, string>>;
};

export type IntegrationCredential = {
  token: string;
  account?: MintedAccount | undefined;
  routingKey?: string | undefined;
};

type Cached = { valueHash: string; minted: Minted };

export type TokenRedaction = {
  add(token: string): void;
  remove(token: string): void;
};

export class CredentialMinter {
  readonly #types = new Map<string, MintedType>();
  readonly #cache = new Map<string, Cached>();
  readonly #pending = new Map<string, Promise<Result<Minted | null, string>>>();
  readonly #retired: Minted[] = [];
  readonly #failures = new Map<
    string,
    { valueHash: string; error: string; until: number }
  >();

  constructor(types: MintedType[]) {
    for (const type of types) this.#types.set(type.name, type);
  }

  routingKey(typeName: string, value: string): string | undefined {
    return this.#types.get(typeName)?.routingKey(value);
  }

  async credential(input: {
    integrationId: string;
    typeName: string | undefined;
    value: string;
    fetch: typeof globalThis.fetch;
    redaction: TokenRedaction;
    now?: number;
  }): Promise<Result<IntegrationCredential, string>> {
    const type =
      input.typeName === undefined
        ? undefined
        : this.#types.get(input.typeName);
    if (type === undefined)
      return input.typeName === undefined
        ? ok({ token: input.value })
        : err("Unknown minted credential type.");
    const now = input.now ?? Date.now();
    this.#dropExpired(now, input.redaction);
    const valueHash = createHash("sha256").update(input.value).digest("hex");
    const cached = this.#cache.get(input.integrationId);
    const reusable =
      cached !== undefined && sameHash(cached.valueHash, valueHash)
        ? cached.minted
        : undefined;
    if (
      reusable !== undefined &&
      reusable.expiresAt.getTime() - MINT_REFRESH_BEFORE_MS > now
    ) {
      return ok(view(reusable));
    }
    const failure = this.#failures.get(input.integrationId);
    if (
      failure !== undefined &&
      failure.until > now &&
      sameHash(failure.valueHash, valueHash)
    ) {
      return err(failure.error);
    }
    const pendingKey = `${input.integrationId}:${valueHash}`;
    let pending = this.#pending.get(pendingKey);
    if (pending === undefined) {
      const previous = reusable;
      pending = Promise.resolve()
        .then(() => type.mint(input.value, input.fetch, previous))
        .catch(() =>
          err(`The ${type.name} credential could not be turned into a token.`),
        )
        .finally(() => this.#pending.delete(pendingKey));
      this.#pending.set(pendingKey, pending);
    }
    const minted = await pending;
    if (minted.isErr()) {
      this.#failures.set(input.integrationId, {
        valueHash,
        error: minted.error,
        until: now + MINT_FAILURE_RETRY_MS,
      });
      return err(minted.error);
    }
    this.#failures.delete(input.integrationId);
    if (minted.value === null) {
      this.forget(input.integrationId);
      return err(
        `The ${type.name} credential could not be turned into a token.`,
      );
    }
    const stored = this.#cache.get(input.integrationId);
    if (stored?.minted !== minted.value) {
      input.redaction.add(minted.value.token);
      if (stored !== undefined) this.#retired.push(stored.minted);
      this.#cache.set(input.integrationId, { valueHash, minted: minted.value });
    }
    return ok(view(minted.value));
  }

  forget(integrationId: string): void {
    this.#failures.delete(integrationId);
    const cached = this.#cache.get(integrationId);
    if (cached === undefined) return;
    this.#retired.push(cached.minted);
    this.#cache.delete(integrationId);
  }

  #dropExpired(now: number, redaction: TokenRedaction): void {
    for (let index = this.#retired.length - 1; index >= 0; index--) {
      const minted = this.#retired[index];
      if (minted !== undefined && minted.expiresAt.getTime() <= now) {
        redaction.remove(minted.token);
        this.#retired.splice(index, 1);
      }
    }
  }
}

function view(minted: Minted): IntegrationCredential {
  return {
    token: minted.token,
    ...(minted.account === undefined ? {} : { account: minted.account }),
    ...(minted.routingKey === undefined
      ? {}
      : { routingKey: minted.routingKey }),
  };
}

function sameHash(a: string | undefined, b: string): boolean {
  if (a === undefined || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
