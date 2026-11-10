import { Trans, useLingui } from "@lingui/react/macro";

import type { ProviderKeyConnectionKind } from "@/definitions/modelConnection.defn";

import { kindLabel } from "./connectionLabels";

export function ProviderKeyDescription({
  kind,
}: {
  kind: ProviderKeyConnectionKind;
}) {
  const { i18n } = useLingui();
  const label = kindLabel(i18n, kind);
  switch (kind) {
    case "anthropic-api":
      return (
        <Trans>
          Agents use an Anthropic API key. Anthropic bills its requests to your
          API account, separately from Claude Pro or Max subscriptions.
        </Trans>
      );
    case "google":
      return (
        <Trans>
          Agents use a Gemini API key from Google AI Studio. Google bills its
          requests to your Gemini API account, separately from Google
          subscriptions.
        </Trans>
      );
    case "kimi-coding":
      return (
        <Trans>
          Enter an API key of your Kimi Code coding plan. Requests count against
          that plan. A key from a pay-as-you-go account can be billed
          differently.
        </Trans>
      );
    case "minimax":
    case "minimax-cn":
    case "zai":
    case "zai-coding-cn":
    case "qwen-token-plan-individual":
    case "qwen-token-plan":
    case "qwen-token-plan-cn":
    case "opencode-go":
    case "xiaomi-token-plan-cn":
    case "xiaomi-token-plan-ams":
    case "xiaomi-token-plan-sgp":
      return (
        <Trans>
          Enter the API key that belongs to your {label}. Requests count against
          that plan. A key from another plan or a pay-as-you-go account can be
          billed differently.
        </Trans>
      );
  }
}
