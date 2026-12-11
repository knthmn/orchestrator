import { describe, expect, it } from "vite-plus/test";

import { HandlerError } from "@/server/triggers/handlerSandbox";

import { parseConfigInput, parseResolvedConfig, storedConfig } from "./config";
import type { IntegrationKind } from "./kinds";

const kind = {
  kind: "fake",
  name: "Fake",
  credential: { description: "" },
  allowedHosts: [],
  handlers: [],
  tools: [],
  config: {
    fields: [
      {
        name: "rules",
        label: "Rules",
        description: "",
        columns: [
          { name: "a", label: "First", description: "" },
          { name: "b", label: "Second", description: "" },
        ],
        maxRows: 2,
      },
    ],
    source: "",
  },
} satisfies IntegrationKind;

const row = { values: { a: "1", b: "2" }, labels: { a: "One", b: "Two" } };

describe("integration config", () => {
  it("parses entries and names the field, row and column of a missing cell", () => {
    expect(
      parseConfigInput(kind, { rules: [{ a: "1", b: "2" }] })._unsafeUnwrap(),
    ).toEqual({
      rules: [{ a: "1", b: "2" }],
    });
    expect(
      parseConfigInput(kind, {
        rules: [
          { a: "1", b: "2" },
          { a: "1", b: " " },
        ],
      })._unsafeUnwrapErr(),
    ).toEqual({
      message: "Enter a second.",
      field: "rules",
      row: 1,
      column: "b",
    });
    expect(
      parseConfigInput(kind, {
        rules: [
          { a: "1", b: "2" },
          { a: "1", b: "2" },
          { a: "1", b: "2" },
        ],
      })._unsafeUnwrapErr(),
    ).toEqual({ message: "Rules takes at most 2 entries.", field: "rules" });
    expect(parseConfigInput(kind, { other: [] })._unsafeUnwrapErr()).toEqual({
      message: "The Fake integration has no setting named other.",
    });
  });

  it("accepts one resolved entry per submitted entry, and rejections with or without a row", () => {
    expect(parseResolvedConfig(kind, { rules: 1 }, { rules: [row] })).toEqual({
      type: "ok",
      config: { rules: [row] },
    });
    expect(
      parseResolvedConfig(
        kind,
        { rules: 2 },
        { error: { message: "Too many", field: "rules" } },
      ),
    ).toEqual({
      type: "rejected",
      problem: { message: "Too many", field: "rules" },
    });
    expect(
      parseResolvedConfig(
        kind,
        { rules: 1 },
        { error: { message: "Bad", field: "rules", row: 0, column: "a" } },
      ),
    ).toEqual({
      type: "rejected",
      problem: { message: "Bad", field: "rules", row: 0, column: "a" },
    });
    expect(() =>
      parseResolvedConfig(kind, { rules: 2 }, { rules: [row] }),
    ).toThrow(HandlerError);
    expect(() => parseResolvedConfig(kind, { rules: 1 }, {})).toThrow(
      HandlerError,
    );
    expect(() =>
      parseResolvedConfig(kind, { rules: 1 }, { error: { field: "rules" } }),
    ).toThrow(HandlerError);
    expect(() =>
      parseResolvedConfig(
        kind,
        { rules: 1 },
        { rules: [{ values: { a: "1" }, labels: {} }] },
      ),
    ).toThrow(HandlerError);
  });

  it("reads a stored config, and an unreadable one as empty", () => {
    expect(storedConfig(kind, { rules: [row] })).toEqual({ rules: [row] });
    expect(storedConfig(kind, {})).toEqual({ rules: [] });
    expect(storedConfig(kind, { rules: "x" })).toEqual({});
    expect(storedConfig(undefined, { rules: [row] })).toEqual({});
  });
});
