import { useQuery } from "@tanstack/react-query";

import { orpc } from "@/lib/orpc";
import { REFRESH_MS } from "@/routes/_authenticated/triggers/-trigger/refresh";
import { sortTriggers } from "@/routes/_authenticated/triggers/-trigger/triggerOrder";

export function useAgentSchedule(agentId: string) {
  const reminders = useQuery({
    ...orpc.reminders.list.queryOptions({ input: { agentId } }),
    refetchInterval: REFRESH_MS,
  });
  const triggers = useQuery({
    ...orpc.triggers.list.queryOptions(),
    refetchInterval: REFRESH_MS,
  });
  const data =
    reminders.data === undefined || triggers.data === undefined
      ? undefined
      : {
          reminders: reminders.data.reminders,
          triggers: sortTriggers(
            triggers.data.triggers.filter(
              (trigger) =>
                trigger.kind === "schedule" &&
                !(trigger.done && !trigger.failing) &&
                trigger.targets.some((target) => target.agentId === agentId),
            ),
            { key: "next", direction: "asc" },
          ),
        };
  return {
    data,
    count:
      data === undefined
        ? undefined
        : data.reminders.length + data.triggers.length,
    isError: reminders.isError || triggers.isError,
    isFetching: reminders.isFetching || triggers.isFetching,
    refetch: () => {
      void reminders.refetch();
      void triggers.refetch();
    },
  };
}

export type AgentScheduleState = ReturnType<typeof useAgentSchedule>;
