import * as z from "zod";

import {
  isDateRangePresetId,
  resolvePreset,
  type DateRangeValue,
} from "@/components/ui/date-range-picker";

export const messagesSearch = z.object({
  agent: z.uuid().optional().catch(undefined),
  agents: z.array(z.uuid()).max(200).optional().catch(undefined),
  scope: z.uuid().optional().catch(undefined),
  sender: z
    .enum(["user", "agent", "trigger", "external"])
    .optional()
    .catch(undefined),
  q: z.string().optional().catch(undefined),
  period: z.string().refine(isDateRangePresetId).optional().catch(undefined),
  from: z.iso.datetime().optional().catch(undefined),
  to: z.iso.datetime().optional().catch(undefined),
});
export type MessagesSearch = z.infer<typeof messagesSearch>;

export function messageDateRange(
  search: MessagesSearch,
): DateRangeValue | null {
  if (search.period && isDateRangePresetId(search.period)) {
    return { kind: "preset", id: search.period };
  }
  if (
    search.from &&
    search.to &&
    Date.parse(search.from) <= Date.parse(search.to)
  ) {
    return {
      kind: "range",
      from: new Date(search.from),
      to: new Date(search.to),
    };
  }
  return null;
}

export function messageFilters(search: MessagesSearch, now: Date) {
  const range = messageDateRange(search);
  const dates =
    range?.kind === "preset" && isDateRangePresetId(range.id)
      ? resolvePreset(range.id, now)
      : range?.kind === "range"
        ? range
        : undefined;
  return {
    agentIds: search.agents?.length
      ? search.agents
      : search.agent
        ? [search.agent]
        : undefined,
    scopeId: search.scope,
    senderKind: search.sender,
    search: search.q,
    from: dates?.from,
    to: dates?.to,
  };
}
