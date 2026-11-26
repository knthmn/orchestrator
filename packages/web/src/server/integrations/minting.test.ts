import { err, ok } from "neverthrow";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  CredentialMinter,
  MINT_FAILURE_RETRY_MS,
  MINT_REFRESH_BEFORE_MS,
  type MintedType,
} from "@/server/integrations/minting";

const fetch = vi.fn() as unknown as typeof globalThis.fetch;
const start = Date.parse("2026-01-01T09:00:00Z");
const hour = 60 * 60 * 1000;

function fakeType() {
  let count = 0;
  const mint = vi.fn((value: string) => {
    if (!value.startsWith("app:")) return Promise.resolve(ok(null));
    if (value === "app:broken") return Promise.resolve(err("broken"));
    if (value === "app:throws") throw new Error("invalid digest");
    count += 1;
    return Promise.resolve(
      ok({
        token: `token-${String(count)}`,
        expiresAt: new Date(start + count * hour),
        account: { id: 1, login: "bot" },
        routingKey: value.slice(4),
      }),
    );
  });
  const type: MintedType = {
    name: "fake",
    routingKey: (value) =>
      value.startsWith("app:") ? value.slice(4) : undefined,
    mint,
  };
  return { type, mint };
}

function redaction() {
  const tokens = new Set<string>();
  return {
    tokens,
    add: (token: string) => {
      tokens.add(token);
    },
    remove: (token: string) => {
      tokens.delete(token);
    },
  };
}

describe("CredentialMinter", () => {
  const input = (
    value: string,
    now: number,
    redacted = redaction(),
    integrationId = "i1",
  ) => ({
    integrationId,
    typeName: "fake",
    value,
    fetch,
    redaction: redacted,
    now,
  });

  it("passes the value through without a minted type or for a plain value", async () => {
    const minter = new CredentialMinter([fakeType().type]);
    expect(
      (
        await minter.credential({
          ...input("plain", start),
          typeName: undefined,
        })
      )._unsafeUnwrap(),
    ).toEqual({ token: "plain" });
    expect(
      (await minter.credential(input("plain", start)))._unsafeUnwrap(),
    ).toEqual({ token: "plain" });
  });

  it("caches a token until shortly before it expires, and redacts it until it expires", async () => {
    const { type, mint } = fakeType();
    const minter = new CredentialMinter([type]);
    const redacted = redaction();
    const first = await minter.credential(input("app:7", start, redacted));
    expect(first._unsafeUnwrap()).toEqual({
      token: "token-1",
      account: { id: 1, login: "bot" },
      routingKey: "7",
    });
    const reused = await minter.credential(
      input("app:7", start + hour - MINT_REFRESH_BEFORE_MS - 1000, redacted),
    );
    expect(reused._unsafeUnwrap().token).toBe("token-1");
    const renewed = await minter.credential(
      input("app:7", start + hour - MINT_REFRESH_BEFORE_MS + 1000, redacted),
    );
    expect(renewed._unsafeUnwrap().token).toBe("token-2");
    expect(mint).toHaveBeenCalledTimes(2);
    expect([...redacted.tokens]).toEqual(["token-1", "token-2"]);

    await minter.credential(input("app:7", start + hour + 1000, redacted));
    expect([...redacted.tokens]).toEqual(["token-2"]);
  });

  it("mints again when the secret value changes", async () => {
    const minter = new CredentialMinter([fakeType().type]);
    await minter.credential(input("app:7", start));
    const changed = await minter.credential(input("app:8", start));
    expect(changed._unsafeUnwrap()).toMatchObject({
      token: "token-2",
      routingKey: "8",
    });
  });

  it("mints again after forget, and stops redacting the forgotten token once it expires", async () => {
    const { type, mint } = fakeType();
    const minter = new CredentialMinter([type]);
    const redacted = redaction();
    await minter.credential(input("app:7", start, redacted));
    minter.forget("i1");
    await minter.credential(input("app:7", start, redacted, "i2"));
    expect(mint).toHaveBeenCalledTimes(2);
    await minter.credential(input("app:7", start + hour + 1, redacted, "i2"));
    expect(redacted.tokens.has("token-1")).toBe(false);
    expect(redacted.tokens.has("token-2")).toBe(true);
  });

  it("shares one mint between concurrent calls", async () => {
    const { type, mint } = fakeType();
    const minter = new CredentialMinter([type]);
    const results = await Promise.all([
      minter.credential(input("app:7", start)),
      minter.credential(input("app:7", start)),
    ]);
    expect(results.map((result) => result._unsafeUnwrap().token)).toEqual([
      "token-1",
      "token-1",
    ]);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("retries a failed mint only after a minute, or when the value changes", async () => {
    const { type, mint } = fakeType();
    const minter = new CredentialMinter([type]);
    await minter.credential(input("app:broken", start));
    const again = await minter.credential(input("app:broken", start + 1000));
    expect(again._unsafeUnwrapErr()).toBe("broken");
    expect(mint).toHaveBeenCalledTimes(1);
    await minter.credential(
      input("app:broken", start + MINT_FAILURE_RETRY_MS + 1),
    );
    expect(mint).toHaveBeenCalledTimes(2);
    const fixed = await minter.credential(input("app:7", start + 2000));
    expect(fixed._unsafeUnwrap().token).toBe("token-1");
  });

  it("returns mint errors, also when the mint throws", async () => {
    const minter = new CredentialMinter([fakeType().type]);
    expect(
      (await minter.credential(input("app:broken", start)))._unsafeUnwrapErr(),
    ).toBe("broken");
    expect(
      (await minter.credential(input("app:throws", start)))._unsafeUnwrapErr(),
    ).toBe("The fake credential could not be turned into a token.");
  });
});
