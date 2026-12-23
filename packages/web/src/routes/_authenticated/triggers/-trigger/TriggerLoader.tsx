import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import type { TriggerDto, TriggerKind } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { REFRESH_MS } from "./refresh";

export function TriggerLoader({
  triggerId,
  kind,
  live = false,
  children,
}: {
  triggerId: string;
  kind: TriggerKind;
  live?: boolean;
  children: (trigger: TriggerDto) => ReactNode;
}) {
  const { t } = useLingui();
  const query = useQuery({
    ...orpc.triggers.get.queryOptions({ input: { triggerId } }),
    refetchInterval: live ? REFRESH_MS : false,
  });
  if (query.data !== undefined) {
    if (query.data.kind !== kind) notFound({ throw: true });
    return children(query.data);
  }
  return query.isError ? (
    <ErrorState
      message={t`The trigger could not be loaded. It may have been deleted.`}
      onRetry={() => {
        void query.refetch();
      }}
      isRetrying={query.isFetching}
    />
  ) : (
    <SkeletonRows label={t`Loading trigger`} />
  );
}
