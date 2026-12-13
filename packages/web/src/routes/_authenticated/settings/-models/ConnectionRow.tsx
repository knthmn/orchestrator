import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { Fact, Facts } from "@/components/page/Facts";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  MODEL_CONNECTION_KINDS,
  type ModelConnectionAuthMethod,
  type ModelConnectionDto,
} from "@/definitions/modelConnection.defn";
import type { ConnectionQuotaDto } from "@/definitions/modelQuota.defn";
import { orpc } from "@/lib/orpc";

import { ConnectionCatalog } from "./ConnectionCatalog";
import { kindLabel } from "./connectionLabels";
import { ConnectionQuota } from "./ConnectionQuota";

export function ConnectionRow({
  connection,
  quota,
  onEdit,
  onRemove,
}: {
  connection: ModelConnectionDto;
  quota: ConnectionQuotaDto | undefined;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const refresh = useMutation(
    orpc.modelConnections.refreshCatalog.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
        void queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        });
      },
    }),
  );
  const refreshModels = () => {
    if (!refresh.isPending) refresh.mutate({ id: connection.id });
  };
  const name = connection.name;
  const capacityWeight = new Intl.NumberFormat(i18n.locale, {
    maximumSignificantDigits: 21,
    notation:
      connection.capacityWeight < 0.001 ||
      connection.capacityWeight >= 1_000_000
        ? "scientific"
        : "standard",
  }).format(connection.capacityWeight);

  const needsRecovery =
    connection.status === "authenticationRequired" ||
    connection.status === "credentialUnreadable";

  return (
    <li className="relative py-5">
      <div className="min-w-0 space-y-4">
        <div className="space-y-1 pe-12">
          <p className="font-medium break-words">{name}</p>
          <p className="text-sm text-muted-foreground">
            {kindLabel(i18n, connection.kind)}
          </p>
        </div>
        <Facts className="grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-3">
          <Fact label={<Trans>Authentication</Trans>}>
            <div className="space-y-2">
              <StateIndicator state={needsRecovery ? "attention" : "quiet"}>
                <StatusText connection={connection} />
              </StateIndicator>
              {needsRecovery ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onEdit}
                  aria-label={t`Reconnect ${name}`}
                >
                  <Trans>Reconnect</Trans>
                </Button>
              ) : null}
            </div>
          </Fact>
          <Fact label={<Trans>Capacity weight</Trans>}>
            <span className="tabular-nums">{capacityWeight}</span>
          </Fact>
        </Facts>
        {connection.catalog === undefined ? null : (
          <ConnectionCatalog
            catalog={connection.catalog}
            pending={refresh.isPending}
            failed={refresh.isError}
            onRetry={refreshModels}
          />
        )}
        {quota === undefined ? null : <ConnectionQuota quota={quota} />}
      </div>
      <div className="absolute end-0 top-4">
        <ActionsMenu label={t`Actions for ${name}`}>
          {connection.catalog === undefined ? null : (
            <DropdownMenuItem
              onClick={refreshModels}
              disabled={refresh.isPending}
            >
              <Trans>Refresh models</Trans>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={onEdit}>
            <Trans>Edit</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trans>Remove</Trans>
          </DropdownMenuItem>
        </ActionsMenu>
      </div>
    </li>
  );
}

function StatusText({ connection }: { connection: ModelConnectionDto }) {
  const methods: readonly ModelConnectionAuthMethod[] =
    MODEL_CONNECTION_KINDS[connection.kind].authMethods;
  const oauth = methods.includes("oauth");
  const apiKey = methods.includes("apiKey");
  switch (connection.status) {
    case "signedIn":
      return <Trans>Signed in</Trans>;
    case "keyStored":
      return <Trans>API key stored</Trans>;
    case "noKey":
      return <Trans>No API key</Trans>;
    case "authenticationRequired":
      return oauth && apiKey ? (
        <Trans>Sign in or enter an API key</Trans>
      ) : oauth ? (
        <Trans>Sign in</Trans>
      ) : (
        <Trans>Enter an API key</Trans>
      );
    case "credentialUnreadable":
      return oauth && (!apiKey || connection.credential === "oauth") ? (
        <Trans>Sign in again</Trans>
      ) : apiKey && (!oauth || connection.credential === "apiKey") ? (
        <Trans>Enter the API key again</Trans>
      ) : (
        <Trans>Sign in or enter an API key</Trans>
      );
  }
}
