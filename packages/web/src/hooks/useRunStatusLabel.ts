import { useLingui } from "@lingui/react/macro";

import type { TriggerRunStatus } from "@/definitions/trigger.defn";

export function useRunStatusLabel() {
  const { t } = useLingui();
  return (status: TriggerRunStatus | null): string => {
    switch (status) {
      case "pending":
        return t`Delivering`;
      case "delivered":
        return t`Delivered`;
      case "empty":
        return t`No messages`;
      case "skipped":
        return t`Skipped, the last message still waits`;
      case "failed":
        return t`Failed`;
      case null:
        return t`Not run yet`;
    }
  };
}
