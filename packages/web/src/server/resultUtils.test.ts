import { call, ORPCError, os } from "@orpc/server";
import { err, ok, type Result } from "neverthrow";
import { describe, expect, it } from "vite-plus/test";
import * as z from "zod";

import { unwrapOrThrowORPC } from "@/server/resultUtils";

type LookupError =
  | { type: "NOT_FOUND" }
  | { type: "CONFLICT"; data: { id: string } };

describe("unwrapOrThrowORPC", () => {
  it("returns the value of an ok result", async () => {
    await expect(call(lookup, { outcome: "ok" })).resolves.toBe("found");
  });

  it("throws the declared error for an error without data", async () => {
    const error = await call(lookup, { outcome: "missing" }).catch(
      (error: unknown) => error,
    );

    expect(error).toBeInstanceOf(ORPCError);
    expect(error).toMatchObject({
      code: "NOT_FOUND",
      defined: true,
      status: 404,
    });
  });

  it("throws the declared error with the error's data", async () => {
    const error = await call(lookup, { outcome: "conflict" }).catch(
      (error: unknown) => error,
    );

    expect(error).toBeInstanceOf(ORPCError);
    expect(error).toMatchObject({
      code: "CONFLICT",
      defined: true,
      status: 409,
      data: { id: "abc" },
    });
  });
});

const lookup = os
  .errors({
    NOT_FOUND: {},
    CONFLICT: { data: z.object({ id: z.string() }) },
  })
  .input(z.object({ outcome: z.enum(["ok", "missing", "conflict"]) }))
  .handler(({ input, errors }) =>
    unwrapOrThrowORPC(resultFor(input.outcome), errors),
  );

function resultFor(
  outcome: "ok" | "missing" | "conflict",
): Result<string, LookupError> {
  switch (outcome) {
    case "ok":
      return ok("found");
    case "missing":
      return err({ type: "NOT_FOUND" });
    case "conflict":
      return err({ type: "CONFLICT", data: { id: "abc" } });
  }
}
