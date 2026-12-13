import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { QuotaAdapter } from "pi-quota";
import {
  fetchAnthropicUsage,
  isAnthropicOAuthToken,
  parseAnthropicUnifiedHeaders,
} from "pi-quota/adapters";

import { API_ID } from "@/server/vendor/pi-claude-code/model-catalog";
import { QUOTA_DIAGNOSTIC } from "@/server/vendor/pi-claude-code/stream";

function quotaHeaders(
  message: AssistantMessage,
): Record<string, string> | undefined {
  const headers: unknown = message.diagnostics?.find(
    (item) => item.type === QUOTA_DIAGNOSTIC,
  )?.details;
  if (headers === null || typeof headers !== "object") return undefined;
  return Object.fromEntries(
    Object.entries(headers).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export const claudeCodeQuota: QuotaAdapter = {
  id: "claude-code",
  minFetchIntervalMs: 180_000,
  matches: (target) =>
    target.model === undefined
      ? "connectionKind" in target && target.connectionKind === "anthropic"
      : target.model.api === API_ID,
  fromMessage(message) {
    const headers = quotaHeaders(message);
    return headers === undefined
      ? undefined
      : parseAnthropicUnifiedHeaders(headers);
  },
  async fetch(target, signal) {
    const key = (await target.auth?.())?.auth.apiKey;
    return isAnthropicOAuthToken(key)
      ? fetchAnthropicUsage(key, signal)
      : undefined;
  },
};
