import { useLingui } from "@lingui/react/macro";

import type { ThinkingLevel } from "@/definitions/modelConnection.defn";

export function useThinkingLevelName() {
  const { t } = useLingui();

  return (level: ThinkingLevel): string => {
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
}
