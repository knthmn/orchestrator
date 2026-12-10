import { useLingui } from "@lingui/react/macro";

import type { ViewLevel } from "@/definitions/agent.defn";

export function useViewLevelLabels() {
  const { t } = useLingui();
  return (level: ViewLevel): string => {
    switch (level) {
      case "people":
        return t`People`;
      case "team":
        return t`Team`;
      case "all":
        return t`All`;
    }
  };
}
