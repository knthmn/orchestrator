import { Trans, useLingui } from "@lingui/react/macro";
import { TriangleAlertIcon } from "lucide-react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  MODEL_CONNECTION_KINDS,
  type ModelConnectionAuthMethod,
  type ModelConnectionDto,
} from "@/definitions/modelConnection.defn";
import type { ConnectionQuotaDto } from "@/definitions/modelQuota.defn";

import { kindLabel } from "./connectionLabels";
import { ConnectionQuota } from "./ConnectionQuota";

export function ConnectionRow({
  connection,
  quota,
  now,
  onEdit,
  onRemove,
}: {
  connection: ModelConnectionDto;
  quota: ConnectionQuotaDto | undefined;
  now: number;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useLingui();
  const name = connection.name;
  const capacityWeight = new Intl.NumberFormat(i18n.locale, {
    maximumSignificantDigits: 21,
    notation:
      connection.capacityWeight < 0.001 ||
      connection.capacityWeight >= 1_000_000
        ? "scientific"
        : "standard",
  }).format(connection.capacityWeight);

  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium break-words">{name}</p>
        <p className="text-sm text-muted-foreground">
          {kindLabel(i18n, connection.kind)}
        </p>
        <p className="flex items-center gap-1 text-sm">
          {connection.status === "authenticationRequired" ||
          connection.status === "credentialUnreadable" ? (
            <TriangleAlertIcon aria-hidden className="size-4 text-attention" />
          ) : null}
          <StatusText connection={connection} />
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          <Trans>Capacity weight {capacityWeight}</Trans>
        </p>
        {quota === undefined ? null : (
          <ConnectionQuota quota={quota} now={now} />
        )}
      </div>
      <ActionsMenu label={t`Actions for ${name}`}>
        <DropdownMenuItem onClick={onEdit}>
          <Trans>Edit</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trans>Remove</Trans>
        </DropdownMenuItem>
      </ActionsMenu>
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
