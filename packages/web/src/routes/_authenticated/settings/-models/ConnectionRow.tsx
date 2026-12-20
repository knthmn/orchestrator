import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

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

import { CatalogError, ConnectionCatalog } from "./ConnectionCatalog";
import { kindLabel } from "./connectionLabels";
import { ConnectionQuota } from "./ConnectionQuota";
import { ModelDisclosure } from "./ModelDisclosure";
import { ProviderIcon } from "./ProviderIcon";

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
  const [expanded, setExpanded] = useState(false);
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

  const error = refresh.isError ? "failed" : connection.catalog?.error;
  return (
    <li className="py-3 text-sm tabular-nums">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @xl:grid-cols-[minmax(0,34%)_1fr_auto]">
        <ModelDisclosure
          name={name}
          expanded={expanded}
          onToggle={() => {
            setExpanded((current) => !current);
          }}
        >
          <span className="mt-0.5 flex items-center gap-1.5 [&>span]:size-3.5">
            <ProviderIcon
              supplier={MODEL_CONNECTION_KINDS[connection.kind].supplier}
            />
            {kindLabel(i18n, connection.kind)}
          </span>
        </ModelDisclosure>
        <div className="col-span-2 row-start-2 min-w-0 space-y-1 ps-5 empty:hidden @xl:col-span-1 @xl:col-start-2 @xl:row-start-1 @xl:ps-0">
          {needsRecovery ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-attention">
                <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
                <StatusText connection={connection} />
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={onEdit}
                aria-label={t`Reconnect ${name}`}
              >
                <Trans>Reconnect</Trans>
              </Button>
            </div>
          ) : null}
          {refresh.isPending ? (
            <span role="status">
              <StateIndicator state="working">
                <Trans>Refreshing</Trans>
              </StateIndicator>
            </span>
          ) : error ? (
            <div
              role={refresh.isError || refresh.isSuccess ? "alert" : undefined}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="inline-flex items-center gap-1.5 text-failed">
                <CircleXIcon aria-hidden className="size-4 shrink-0" />
                <CatalogError error={error} />
              </span>
              {error === "unsupported" ? null : (
                <Button
                  aria-label={t`Retry model refresh for ${name}`}
                  size="sm"
                  variant="outline"
                  onClick={refreshModels}
                >
                  <Trans>Retry</Trans>
                </Button>
              )}
            </div>
          ) : null}
          {quota === undefined ? null : <ConnectionQuota quota={quota} />}
        </div>
        <div className="col-start-2 row-start-1 @xl:col-start-3">
          <ActionsMenu label={t`Actions for ${name}`}>
            <DropdownMenuItem onClick={onEdit}>
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            {connection.catalog === undefined ? null : (
              <DropdownMenuItem
                onClick={() => {
                  setExpanded(true);
                  refreshModels();
                }}
                disabled={refresh.isPending}
              >
                <Trans>Refresh models</Trans>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onClick={onRemove}>
              <Trans>Remove</Trans>
            </DropdownMenuItem>
          </ActionsMenu>
        </div>
      </div>
      {expanded ? (
        <div className="ms-5 mt-2 space-y-3 border-s ps-4">
          <Facts className="grid-cols-2 gap-y-3 sm:grid-cols-3">
            {needsRecovery ? null : (
              <Fact label={<Trans>Authentication</Trans>}>
                <StatusText connection={connection} />
              </Fact>
            )}
            <Fact label={<Trans>Capacity weight</Trans>}>
              <span className="tabular-nums">{capacityWeight}</span>
            </Fact>
            {quota?.extraUsage?.enabled === false ? (
              <Fact label={<Trans>Extra usage</Trans>}>
                <Trans>Off</Trans>
              </Fact>
            ) : null}
          </Facts>
          {connection.catalog === undefined ? null : (
            <ConnectionCatalog
              catalog={connection.catalog}
              failed={refresh.isError}
            />
          )}
        </div>
      ) : null}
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
