import { Trans, useLingui } from "@lingui/react/macro";
import { EllipsisIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";

export function ConnectionRow({
  connection,
  onEdit,
  onRemove,
}: {
  connection: ModelConnectionDto;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const name = connection.name;

  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium break-words">{name}</p>
        <p className="text-sm text-muted-foreground">
          {connection.kind === "anthropic" ? (
            <Trans>Anthropic subscription</Trans>
          ) : (
            <Trans>OpenAI-compatible endpoint</Trans>
          )}
          {" · "}
          <StatusText connection={connection} />
        </p>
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
  switch (connection.status) {
    case "signedIn":
      return <Trans>Signed in</Trans>;
    case "keyStored":
      return <Trans>API key stored</Trans>;
    case "noKey":
      return <Trans>No API key</Trans>;
    case "credentialUnreadable":
      return connection.kind === "anthropic" ? (
        <Trans>Sign in again</Trans>
      ) : (
        <Trans>Enter the API key again</Trans>
      );
  }
}
