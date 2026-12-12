import { Trans, useLingui } from "@lingui/react/macro";
import { EllipsisIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  const weight = new Intl.NumberFormat(i18n.locale, {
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
          {" · "}
          <StatusText connection={connection} />
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          <Trans>Capacity weight {weight}</Trans>
        </p>
        {quota === undefined ? null : (
          <ConnectionQuota quota={quota} now={now} />
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Actions for ${name}`}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit}>
            <Trans>Edit</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trans>Remove</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
