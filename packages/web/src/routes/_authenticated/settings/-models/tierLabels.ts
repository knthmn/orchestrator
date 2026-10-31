import { useLingui } from "@lingui/react/macro";

import type { ThinkingLevel } from "@/definitions/modelConnection.defn";
import type { ModelTierName } from "@/definitions/modelTier.defn";

export function useTierLabels() {
  const { t } = useLingui();

  const tierName = (tier: ModelTierName): string => {
    switch (tier) {
      case "small":
        return t`Small`;
      case "medium":
        return t`Medium`;
      case "large":
        return t`Large`;
    }
  };

  const thinkingLevelName = (level: ThinkingLevel): string => {
    switch (level) {
      case "off":
        return t`No thinking`;
      case "minimal":
        return t`Minimal thinking`;
      case "low":
        return t`Low thinking`;
      case "medium":
        return t`Medium thinking`;
      case "high":
        return t`High thinking`;
      case "xhigh":
        return t`Extra high thinking`;
      case "max":
        return t`Maximum thinking`;
    }
  };

  return { tierName, thinkingLevelName };
}
