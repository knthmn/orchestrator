import { createHash } from "node:crypto";

import * as z from "zod";

import { INTEGRATION_FIELD_MAX_LENGTH } from "@/definitions/integration.defn";
import { HandlerError } from "@/server/triggers/handlerSandbox";

export const CI_SIGNALS_MAX = 20;
export const CI_RUNS_MAX = 200;
export const CI_QUIET_MS = 30_000;
export const CI_RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
export const CI_WAKES_PER_HOUR = 3;
export const CI_WAKE_WINDOW_MS = 60 * 60_000;

const Field = z.string().trim().min(1).max(INTEGRATION_FIELD_MAX_LENGTH);
const Url = z
  .string()
  .max(2000)
  .refine((value) => URL.parse(value)?.protocol === "https:");

const CiSignalSchema = z.strictObject({
  objectRef: Field,
  sha: Field.exactOptional(),
});
export type CiSignal = z.infer<typeof CiSignalSchema>;

const CiRunStatusSchema = z.enum([
  "pending",
  "success",
  "failure",
  "cancelled",
  "skipped",
  "manual",
  "unknown",
]);

const CiRunSchema = z.strictObject({
  id: Field,
  name: Field,
  attempt: z.number().int().min(1).max(1_000_000),
  status: CiRunStatusSchema,
  url: Url.exactOptional(),
});
export type CiRun = z.infer<typeof CiRunSchema>;

const CiRefreshSchema = z.strictObject({
  state: z.enum(["open", "closed", "merged", "missing"]),
  head: Field.nullable(),
  verified: z.boolean(),
  url: Url.exactOptional(),
  runs: z.array(CiRunSchema).max(CI_RUNS_MAX),
  unavailable: z.array(Field).max(20).exactOptional(),
});
export type CiRefresh = z.infer<typeof CiRefreshSchema>;

export function parseCiSignals(value: unknown): CiSignal[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new HandlerError("ci must be an array.");
  if (value.length > CI_SIGNALS_MAX) {
    throw new HandlerError(
      `handle can return at most ${String(CI_SIGNALS_MAX)} ci entries.`,
    );
  }
  return value.map((item: unknown, index) => {
    const parsed = CiSignalSchema.safeParse(item);
    if (!parsed.success) {
      throw new HandlerError(
        `ci[${String(index)}]: a ci entry has only objectRef and sha?.`,
      );
    }
    return parsed.data;
  });
}

export function parseCiRefresh(value: unknown): CiRefresh {
  const parsed = CiRefreshSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.map(String).join(".") ?? "";
    throw new HandlerError(
      `refresh returned an invalid result${path === "" ? "" : ` at ${path}`}: ${issue?.message ?? "invalid"}.`,
    );
  }
  const ids = new Set(
    parsed.data.runs.map((run) => `${run.id}\u0000${String(run.attempt)}`),
  );
  if (ids.size !== parsed.data.runs.length) {
    throw new HandlerError("refresh returned the same run attempt twice.");
  }
  return parsed.data;
}

export function settled(refresh: CiRefresh): boolean {
  if (refresh.runs.some((run) => run.status === "pending")) return false;
  return refresh.runs.length > 0 || (refresh.unavailable ?? []).length > 0;
}

export function fingerprint(refresh: CiRefresh): string {
  const runs = refresh.runs
    .map((run) => [run.id, run.attempt, run.status] as const)
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] < b[0] ? -1 : 1));
  const unavailable = [...(refresh.unavailable ?? [])].sort();
  return createHash("sha256")
    .update(JSON.stringify({ runs, unavailable }))
    .digest("hex");
}

export type CiOutcome =
  | "failed"
  | "incomplete"
  | "waiting for manual action"
  | "cancelled"
  | "passed";

export function outcome(refresh: CiRefresh): CiOutcome {
  const statuses = new Set(refresh.runs.map((run) => run.status));
  if (statuses.has("failure")) return "failed";
  if ((refresh.unavailable ?? []).length > 0 || statuses.has("unknown"))
    return "incomplete";
  if (statuses.has("manual")) return "waiting for manual action";
  if (statuses.has("cancelled")) return "cancelled";
  return "passed";
}

export function summaryText(
  objectRef: string,
  sha: string,
  refresh: CiRefresh,
): string {
  const line = (value: string) => value.replace(/\s+/g, " ").trim();
  const runs = [...refresh.runs].sort((a, b) =>
    a.name === b.name ? a.id.localeCompare(b.id) : a.name.localeCompare(b.name),
  );
  const lines = [
    `CI ${outcome(refresh)} for ${objectRef} at ${line(sha)}.`,
    ...runs.map(
      (run) =>
        `- ${line(run.name)}: ${run.status}${run.attempt > 1 ? ` (attempt ${String(run.attempt)})` : ""}${run.url === undefined ? "" : ` ${line(run.url)}`}`,
    ),
    ...(refresh.unavailable ?? []).map(
      (reason) => `- Unavailable: ${line(reason)}`,
    ),
    ...(refresh.url === undefined ? [] : [line(refresh.url)]),
    "Provider status only: it does not approve a merge. Read the required checks again before acting.",
  ];
  return lines.join("\n");
}
