import { Trans, useLingui } from "@lingui/react/macro";

import { RelativeTime } from "@/components/ui/relative-time";
import type { ModelCatalogStatus } from "@/definitions/modelConnection.defn";

export function CatalogError({
  error,
}: {
  error: NonNullable<ModelCatalogStatus["error"]>;
}) {
  switch (error) {
    case "unsupported":
      return <Trans>Refresh not supported.</Trans>;
    case "signIn":
      return <Trans>Sign in to refresh Claude Code models.</Trans>;
    case "missingCli":
      return (
        <Trans>Install Claude Code on the server to refresh models.</Trans>
      );
    case "failed":
      return <Trans>Model refresh failed</Trans>;
  }
}

export function ConnectionCatalog({
  catalog,
  failed,
}: {
  catalog: ModelCatalogStatus;
  failed: boolean;
}) {
  const { t } = useLingui();
  const source = catalog.source === "pi" ? t`pi catalog` : t`Claude Code CLI`;
  const lastCheck =
    catalog.checkedAt === null ? null : new Date(catalog.checkedAt);
  return (
    <div className="grid gap-x-2 gap-y-0.5 @sm:grid-cols-[6.5rem_1fr]">
      <dt className="font-medium text-foreground">
        <Trans>Catalog</Trans>
      </dt>
      <dd className="min-w-0 space-y-1">
        <p>
          {lastCheck === null ? (
            <Trans>{source}, bundled models only</Trans>
          ) : failed || catalog.error !== null ? (
            <Trans>
              {source}, last successful refresh{" "}
              <RelativeTime date={lastCheck} />
            </Trans>
          ) : catalog.source === "pi" ? (
            <Trans>
              {source}, refreshed <RelativeTime date={lastCheck} /> (includes
              bundled models)
            </Trans>
          ) : (
            <Trans>
              {source}, refreshed <RelativeTime date={lastCheck} />
            </Trans>
          )}
        </p>
        {catalog.empty ? (
          <p>
            <Trans>The source returned no models.</Trans>
          </p>
        ) : null}
        {catalog.incomplete.length > 0 ? (
          <div>
            <p>
              <Trans>Metadata incomplete</Trans>
            </p>
            <ModelIds ids={catalog.incomplete} />
          </div>
        ) : null}
        {catalog.retained.length > 0 ? (
          <div>
            <p>
              <Trans>Retained for existing selections</Trans>
            </p>
            <ModelIds ids={catalog.retained} />
          </div>
        ) : null}
      </dd>
    </div>
  );
}

function ModelIds({ ids }: { ids: string[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs">
      {ids.map((id) => (
        <li key={id} className="min-w-0 [overflow-wrap:anywhere]">
          {id}
        </li>
      ))}
    </ul>
  );
}
