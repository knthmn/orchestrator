import { describe, expect, it } from "vite-plus/test";

import { HandlerError } from "@/server/triggers/handlerSandbox";

import {
  configValues,
  connectionHosts,
  parseConfigInput,
  parseResolvedConfig,
  selfHostedHost,
  settingHost,
  storedConfig,
} from "./config";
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

const hosted = {
  ...kind,
  allowedHosts: ["fixed.example"],
  hostSetting: { field: "service", column: "url" },
  config: {
    fields: [
      {
        name: "service",
        label: "Service",
        description: "",
        columns: [{ name: "url", label: "URL", description: "" }],
        maxRows: 1,
      },
    ],
    source: "",
  },
} satisfies IntegrationKind;

const row = { values: { a: "1", b: "2" }, labels: { a: "One", b: "Two" } };

describe("integration config", () => {
  it("names the host of a self-hosted service but not of its cloud", () => {
    const cloud = {
      ...hosted,
      hostSetting: { ...hosted.hostSetting, cloudHost: "api.fake.example" },
    };
    const at = (url: string) => ({ service: [{ url }] });
    expect(selfHostedHost(cloud, at("https://fake.example.com"))).toBe(
      "fake.example.com",
    );
    expect(selfHostedHost(cloud, at("https://api.fake.example"))).toBeNull();
    expect(selfHostedHost(cloud, {})).toBeNull();
    expect(selfHostedHost(kind, {})).toBeNull();
  });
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

  it("takes the host of a public https URL setting", () => {
    expect(
      settingHost(hosted, {
        service: [{ url: "https://Plane.Example.com/app" }],
      })._unsafeUnwrap(),
    ).toBe("plane.example.com");
    expect(
      connectionHosts(hosted, {
        service: [{ url: "https://plane.example.com" }],
      }),
    ).toEqual(["fixed.example", "plane.example.com"]);
    expect(connectionHosts(hosted, {})).toEqual(["fixed.example"]);
    expect(settingHost(kind, {})._unsafeUnwrap()).toBeUndefined();
  });

  it.each([
    "http://plane.example.com",
    "https://localhost",
    "https://10.0.0.1",
    "https://plane.internal",
    "https://user:pass@plane.example.com",
    "not a url",
  ])("refuses %s as a service URL", (url) => {
    expect(
      settingHost(hosted, { service: [{ url }] })._unsafeUnwrapErr(),
    ).toMatchObject({ field: "service", row: 0, column: "url" });
    expect(connectionHosts(hosted, { service: [{ url }] })).toEqual([
      "fixed.example",
    ]);
  });

  const defaulted = {
    ...hosted,
    allowedHosts: [],
    hostSetting: {
      field: "service",
      column: "url",
      defaultUrl: "https://default.example.com",
      originOnly: true,
    },
  } satisfies IntegrationKind;

  it("falls back to the default URL and takes a set origin", () => {
    expect(connectionHosts(defaulted, { service: [] })).toEqual([
      "default.example.com",
    ]);
    expect(
      connectionHosts(defaulted, {
        service: [{ url: "https://Git.Example.com/" }],
      }),
    ).toEqual(["git.example.com"]);
  });

  it.each([{ service: "x" }, { service: [{}] }, { service: [{ values: {} }] }])(
    "gives no host for the malformed stored setting %j",
    (stored) => {
      expect(
        connectionHosts(
          defaulted,
          configValues(storedConfig(defaulted, stored)),
        ),
      ).toEqual([]);
    },
  );

  it.each([
    "https://git.example.com/gitlab",
    "https://git.example.com:8443",
    "https://git.example.com:443/x",
    "https://git.example.com/?a=1",
    "https://git.example.com/#top",
    "https://git.example.com?",
    "http://git.example.com",
  ])("refuses %s as an origin-only URL", (url) => {
    expect(
      settingHost(defaulted, { service: [{ url }] })._unsafeUnwrapErr(),
    ).toMatchObject({ field: "service", column: "url" });
    expect(connectionHosts(defaulted, { service: [{ url }] })).toEqual([]);
  });
});
