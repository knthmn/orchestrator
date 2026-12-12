import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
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
  staticData: {
    Breadcrumb: ({ render }: BreadcrumbRendererProps) =>
      render({
        label: <Trans>Model providers</Trans>,
        linkOptions: { to: "/settings/models" },
      }),
  },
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
    <div className="space-y-8">
      <PageHeader
        title={<Trans>Model providers</Trans>}
        actions={
          <AddConnectionMenu
            triggerRef={addButtonRef}
            onAdd={(kind) => {
              setDialog({ kind, id: undefined });
            }}
          />
        }
      />
      <Section
        className="pt-0"
        title={<Trans>Connections</Trans>}
        count={connections.length}
      >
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
        {list.isError && list.data !== undefined ? (
          <InlineError
            message={<Trans>The connections could not be refreshed.</Trans>}
            onRetry={() => {
              void list.refetch();
            }}
            isRetrying={list.isFetching}
          />
        ) : null}
        {list.isPending ? (
          <SkeletonRows variant="prose" label={t`Loading connections…`} />
        ) : list.isError && list.data === undefined ? (
          <ErrorState
            message={<Trans>The connections could not be loaded.</Trans>}
            onRetry={() => {
              void list.refetch();
            }}
            isRetrying={list.isFetching}
          />
        ) : connections.length === 0 ? (
          <EmptyState
            title={<Trans>No provider is connected.</Trans>}
            description={
              <Trans>
                Use Add connection to connect a subscription, coding plan, API
                key or endpoint.
              </Trans>
            }
          />
        ) : (
          <>
            {quotas.isPending ? (
              <SkeletonRows
                variant="prose"
                rows={1}
                label={t`Loading quotas…`}
              />
            ) : null}
            {quotas.isError ? (
              <InlineError
                message={<Trans>The quotas could not be loaded.</Trans>}
                onRetry={() => {
                  void quotas.refetch();
                }}
                isRetrying={quotas.isFetching}
              />
            ) : null}
            <ul className="divide-y border-y">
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
          </>
        )}
      </Section>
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
