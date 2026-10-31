import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { type Ref, useRef, useState } from "react";

import { BaseContainer } from "@/components/ui/base-container";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
  ModelConnectionDto,
  ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { ClaudeCodeMissing } from "./-models/ClaudeCodeMissing";
import { ConnectionRow } from "./-models/ConnectionRow";
import { EndpointDialog } from "./-models/EndpointDialog";
import { ModelTiersCard } from "./-models/ModelTiersCard";
import { RemoveConnectionDialog } from "./-models/RemoveConnectionDialog";
import { SubscriptionDialog } from "./-models/SubscriptionDialog";

export const Route = createFileRoute("/_authenticated/settings/models")({
  component: ModelSettingsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Model providers`) }] }),
});

type OpenDialog =
  | { kind: "anthropic"; id: ModelConnectionId | undefined }
  | { kind: "endpoint"; id: ModelConnectionId | undefined }
  | undefined;

function ModelSettingsPage() {
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const [dialog, setDialog] = useState<OpenDialog>();
  const { t } = useLingui();
  const [removing, setRemoving] = useState<ModelConnectionDto | undefined>();
  const [notice, setNotice] = useState("");
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const connections = list.data?.connections ?? [];
  const dialogConnection = connections.find(
    (connection) => connection.id === dialog?.id,
  );

  return (
    <BaseContainer className="space-y-6 py-12">
      <Link
        to="/dashboard"
        className={buttonVariants({ variant: "link", className: "px-0" })}
      >
        <Trans>Back to the dashboard</Trans>
      </Link>
      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>
              <h1>
                <Trans>Model providers</Trans>
              </h1>
            </CardTitle>
            <CardDescription>
              <Trans>
                Connect the accounts and servers that agents use for models.
              </Trans>
            </CardDescription>
          </div>
          <AddConnectionMenu
            triggerRef={addButtonRef}
            onAdd={(kind) => {
              setDialog({ kind, id: undefined });
            }}
          />
        </CardHeader>
        <CardContent className="space-y-6">
          <p role="status" className="sr-only">
            {notice}
          </p>
          {list.data !== undefined &&
          !list.data.claudeCode.found &&
          connections.some((item) => item.kind === "anthropic") ? (
            <ClaudeCodeMissing />
          ) : null}
          {list.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              <Trans>Loading connections…</Trans>
            </p>
          ) : list.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>
                The connections could not be loaded. Reload the page.
              </Trans>
            </p>
          ) : connections.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                No provider is connected. Add an Anthropic subscription or an
                OpenAI-compatible endpoint so that agents can use models.
              </Trans>
            </p>
          ) : (
            <ul className="divide-y">
              {connections.map((connection) => (
                <ConnectionRow
                  key={connection.id}
                  connection={connection}
                  onEdit={() => {
                    setDialog({ kind: connection.kind, id: connection.id });
                  }}
                  onRemove={() => {
                    setNotice("");
                    setRemoving(connection);
                  }}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <ModelTiersCard />

      {dialog?.kind === "anthropic" ? (
        <SubscriptionDialog
          key={dialog.id ?? "new"}
          connectionId={dialog.id}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      ) : null}
      {dialog?.kind === "endpoint" ? (
        <EndpointDialog
          key={dialog.id ?? "new"}
          connection={dialogConnection}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      ) : null}
      {removing === undefined ? null : (
        <RemoveConnectionDialog
          key={removing.id}
          connection={removing}
          onClose={() => {
            setRemoving(undefined);
          }}
          onRemoved={(name) => {
            setRemoving(undefined);
            setNotice(t`Removed ${name}.`);
            requestAnimationFrame(() => {
              addButtonRef.current?.focus();
            });
          }}
        />
      )}
    </BaseContainer>
  );
}

function AddConnectionMenu({
  triggerRef,
  onAdd,
}: {
  triggerRef: Ref<HTMLButtonElement>;
  onAdd: (kind: "anthropic" | "endpoint") => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button ref={triggerRef} />}>
        <Trans>Add connection</Trans>
        <ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={() => {
            onAdd("anthropic");
          }}
        >
          <Trans>Anthropic subscription</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            onAdd("endpoint");
          }}
        >
          <Trans>OpenAI-compatible endpoint</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
