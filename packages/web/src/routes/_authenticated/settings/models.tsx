import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  isOAuthConnectionKind,
  isProviderKeyConnectionKind,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionDto,
  type ModelConnectionId,
  type ModelConnectionKind,
} from "@/definitions/modelConnection.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AddConnectionMenu } from "./-models/AddConnectionMenu";
import { ClaudeCodeMissing } from "./-models/ClaudeCodeMissing";
import { ConnectionRow } from "./-models/ConnectionRow";
import { EndpointDialog } from "./-models/EndpointDialog";
import { ModelPoolsSection } from "./-models/ModelPoolsSection";
import { ProviderKeyDialog } from "./-models/ProviderKeyDialog";
import { RemoveConnectionDialog } from "./-models/RemoveConnectionDialog";
import { SubscriptionDialog } from "./-models/SubscriptionDialog";

export const Route = createFileRoute("/_authenticated/settings/models")({
  component: ModelSettingsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Model providers`) }] }),
});

const QUOTA_REFRESH_MS = 60_000;

type OpenDialog =
  | { kind: ModelConnectionKind; id: ModelConnectionId | undefined }
  | undefined;

function ModelSettingsPage() {
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const quotas = useQuery({
    ...orpc.modelConnections.quotas.queryOptions(),
    refetchInterval: QUOTA_REFRESH_MS,
  });
  const quotaFor = new Map(
    (quotas.data?.quotas ?? []).map((quota) => [quota.connectionId, quota]),
  );
  const now = quotas.dataUpdatedAt;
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
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>
              <h2>
                <Trans>Model providers</Trans>
              </h2>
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
          connections.some(
            (item) => MODEL_CONNECTION_KINDS[item.kind].requiresClaudeCode,
          ) ? (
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
                No provider is connected. Add a subscription, a coding plan, an
                API key or an OpenAI-compatible endpoint so that agents can use
                models.
              </Trans>
            </p>
          ) : (
            <ul className="divide-y">
              {connections.map((connection) => (
                <ConnectionRow
                  key={connection.id}
                  connection={connection}
                  quota={quotaFor.get(connection.id)}
                  now={now}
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
      <ModelPoolsSection />

      {dialog === undefined ? null : (
        <ConnectionDialog
          key={`${dialog.kind}:${dialog.id ?? "new"}`}
          dialog={dialog}
          connection={dialogConnection}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      )}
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
    </div>
  );
}

function ConnectionDialog({
  dialog,
  connection,
  onClose,
}: {
  dialog: { kind: ModelConnectionKind; id: ModelConnectionId | undefined };
  connection: ModelConnectionDto | undefined;
  onClose: () => void;
}) {
  const kind = dialog.kind;
  switch (MODEL_CONNECTION_KINDS[kind].editor) {
    case "subscription":
      return isOAuthConnectionKind(kind) ? (
        <SubscriptionDialog
          kind={kind}
          connectionId={dialog.id}
          onClose={onClose}
        />
      ) : null;
    case "providerKey":
      return isProviderKeyConnectionKind(kind) ? (
        <ProviderKeyDialog
          kind={kind}
          connection={connection}
          onClose={onClose}
        />
      ) : null;
    case "endpoint":
      return <EndpointDialog connection={connection} onClose={onClose} />;
  }
}
