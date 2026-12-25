import { useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { NotFound } from "@/components/page/NotFound";
import type { TriggerDto, TriggerKind } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { REFRESH_MS } from "./refresh";

function isMissing(error: unknown): boolean {
  return (
    error instanceof ORPCError &&
    isDefinedError(error) &&
    error.code === "TRIGGER_NOT_FOUND"
  );
}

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
  const queryClient = useQueryClient();
  const [isGone, setIsGone] = useState(false);
  const query = useQuery({
    ...orpc.triggers.get.queryOptions({ input: { triggerId } }),
    refetchInterval: ({ state }) =>
      live && !isGone && !isMissing(state.error) ? REFRESH_MS : false,
  });
  const isMissingNow = isMissing(query.error);
  if (live && isMissingNow && !isGone) setIsGone(true);
  useEffect(() => {
    if (!isGone) return undefined;
    return () => {
      queryClient.removeQueries({
        queryKey: orpc.triggers.get.key({ input: { triggerId } }),
      });
    };
  }, [isGone, queryClient, triggerId]);
  if (isGone || (isMissingNow && query.data === undefined)) return <NotFound />;
  if (query.data !== undefined) {
    if (query.data.kind !== kind) return <NotFound />;
    return children(query.data);
  }
  return query.isError ? (
    <ErrorState
      message={t`The trigger could not be loaded.`}
      onRetry={() => {
        void query.refetch();
      }}
      isRetrying={query.isFetching}
    />
  ) : (
    <SkeletonRows label={t`Loading trigger`} />
  );
}
