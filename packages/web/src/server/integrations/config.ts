import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import {
  CONFIG_VALUE_MAX_LENGTH,
  type ConfigInput,
  type ConfigProblem,
} from "@/definitions/integration.defn";
import { HandlerError } from "@/server/triggers/handlerSandbox";
import { checkHost } from "@/server/triggers/hosts";

import type { IntegrationKind } from "./kinds";

type StoredRow = {
  values: Record<string, string>;
  labels: Record<string, string>;
};

export type StoredConfig = Record<string, StoredRow[]>;

export type ConfigRows = Record<string, Record<string, string>[]>;

export type ResolvedConfig =
  | { type: "ok"; config: StoredConfig }
  | { type: "rejected"; problem: ConfigProblem };

const Value = z.string().trim().min(1).max(CONFIG_VALUE_MAX_LENGTH);

export function parseConfigInput(
  kind: IntegrationKind,
  input: ConfigInput,
): Result<ConfigRows, ConfigProblem> {
  const fields = kind.config?.fields ?? [];
  const rows: ConfigRows = {};
  for (const [name, value] of Object.entries(input)) {
    const field = fields.find((item) => item.name === name);
    if (field === undefined) {
      return err({
        message: `The ${kind.name} integration has no setting named ${name}.`,
      });
    }
    if (value.length > field.maxRows) {
      return err({
        message: `${field.label} takes at most ${String(field.maxRows)} entries.`,
        field: name,
      });
    }
    const parsed: Record<string, string>[] = [];
    for (const [index, row] of value.entries()) {
      const out: Record<string, string> = {};
      for (const column of field.columns) {
        const cell = Value.safeParse(row[column.name]);
        if (!cell.success) {
          return err({
            message: `Enter a ${column.label.toLowerCase()}.`,
            field: name,
            row: index,
            column: column.name,
          });
        }
        out[column.name] = cell.data;
      }
      parsed.push(out);
    }
    rows[name] = parsed;
  }
  return ok(rows);
}

const Rejection = z.object({
  error: z.object({
    message: z.string().min(1).max(1000),
    field: z.string().max(64),
    row: z.number().int().min(0).optional(),
    column: z.string().max(64).optional(),
  }),
});

export function parseResolvedConfig(
  kind: IntegrationKind,
  submitted: Record<string, number>,
  value: unknown,
): ResolvedConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HandlerError(
      "resolve must return an object like { field: [{ values: {…}, labels: {…} }] } or { error: { message, field, row, column? } }.",
    );
  }
  if ("error" in value) {
    const rejection = Rejection.safeParse(value);
    if (!rejection.success) {
      throw new HandlerError(
        "resolve returned an error without a message and a field: { error: { message, field, row?, column? } }.",
      );
    }
    const { message, field, row, column } = rejection.data.error;
    return {
      type: "rejected",
      problem: {
        message,
        field,
        ...(row === undefined ? {} : { row }),
        ...(column === undefined ? {} : { column }),
      },
    };
  }
  const config: StoredConfig = {};
  for (const field of kind.config?.fields ?? []) {
    const expected = submitted[field.name];
    if (expected === undefined) continue;
    const rows: unknown = (value as Record<string, unknown>)[field.name];
    if (!Array.isArray(rows) || rows.length !== expected) {
      throw new HandlerError(
        `resolve must return one entry of ${field.name} for each of the ${String(expected)} it got.`,
      );
    }
    config[field.name] = rows.map((row: unknown) => {
      const record = (row ?? {}) as { values?: unknown; labels?: unknown };
      const values: Record<string, string> = {};
      const labels: Record<string, string> = {};
      for (const column of field.columns) {
        const cell = Value.safeParse(
          (record.values as Record<string, unknown> | undefined)?.[column.name],
        );
        if (!cell.success) {
          throw new HandlerError(
            `resolve returned an entry of ${field.name} without ${column.name}.`,
          );
        }
        values[column.name] = cell.data;
        const label = Value.safeParse(
          (record.labels as Record<string, unknown> | undefined)?.[column.name],
        );
        labels[column.name] = label.success ? label.data : cell.data;
      }
      return { values, labels };
    });
  }
  return { type: "ok", config };
}

export function storedConfig(
  kind: IntegrationKind | undefined,
  value: unknown,
): StoredConfig {
  if (kind === undefined) return {};
  try {
    const record = (value ?? {}) as Record<string, unknown>;
    const parsed = parseResolvedConfig(
      kind,
      Object.fromEntries(
        (kind.config?.fields ?? []).map((field) => {
          const rows = record[field.name];
          return [field.name, Array.isArray(rows) ? rows.length : 0];
        }),
      ),
      {
        ...Object.fromEntries(
          (kind.config?.fields ?? []).map((field) => [field.name, []]),
        ),
        ...record,
      },
    );
    return parsed.type === "ok" ? parsed.config : {};
  } catch {
    return {};
  }
}

export function configValues(config: StoredConfig): ConfigRows {
  return Object.fromEntries(
    Object.entries(config).map(([name, rows]) => [
      name,
      rows.map((row) => row.values),
    ]),
  );
}

function settingUrl(
  kind: IntegrationKind,
  rows: ConfigRows,
): string | undefined {
  const setting = kind.hostSetting;
  if (setting === undefined) return undefined;
  const entries = rows[setting.field];
  return entries?.length === 0
    ? setting.defaultUrl
    : entries?.[0]?.[setting.column];
}

export function settingHost(
  kind: IntegrationKind,
  rows: ConfigRows,
): Result<string | undefined, ConfigProblem> {
  const setting = kind.hostSetting;
  if (setting === undefined) return ok(undefined);
  const value = settingUrl(kind, rows);
  if (value === undefined) return ok(undefined);
  const problem = {
    message: setting.originOnly
      ? "Enter an https URL with a public host name, port 443 and no path, such as https://gitlab.example.com."
      : "Enter an https URL with a public host name.",
    field: setting.field,
    row: 0,
    column: setting.column,
  };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return err(problem);
  }
  const host = checkHost(url.hostname);
  if (
    url.protocol !== "https:" ||
    host === undefined ||
    url.username !== "" ||
    url.password !== ""
  )
    return err(problem);
  if (
    setting.originOnly &&
    (url.port !== "" ||
      url.pathname !== "/" ||
      value.includes("?") ||
      value.includes("#"))
  )
    return err(problem);
  return ok(host);
}

export function selfHostedHost(
  kind: IntegrationKind,
  rows: ConfigRows,
): string | null {
  const host = settingHost(kind, rows).unwrapOr(undefined);
  return host === undefined || host === kind.hostSetting?.cloudHost
    ? null
    : host;
}

export function settingOrigin(
  kind: IntegrationKind,
  rows: ConfigRows,
): string | undefined {
  const value = settingUrl(kind, rows);
  return value !== undefined && settingHost(kind, rows).isOk()
    ? new URL(value).origin
    : undefined;
}

export function connectionHosts(
  kind: IntegrationKind,
  rows: ConfigRows,
): string[] {
  const host = settingHost(kind, rows);
  return host.isOk() && host.value !== undefined
    ? [...kind.allowedHosts, host.value]
    : kind.allowedHosts;
}
