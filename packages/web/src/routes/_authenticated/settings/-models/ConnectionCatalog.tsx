import { Trans } from "@lingui/react/macro";

import { Fact, Facts } from "@/components/page/Facts";
import { InlineError } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";
import type { ModelCatalogStatus } from "@/definitions/modelConnection.defn";

function ErrorMessage({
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
      return <Trans>The model catalog could not be refreshed.</Trans>;
  }
}

export function ConnectionCatalog({
  catalog,
  pending,
  failed,
  onRetry,
}: {
  catalog: ModelCatalogStatus;
  pending: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const error = failed ? "failed" : catalog.error;
  return (
    <div className="max-w-2xl space-y-3 border-t pt-3">
      <Facts className="grid-cols-2 sm:grid-cols-3">
        <Fact label={<Trans>Catalog source</Trans>}>
          {catalog.source === "pi" ? (
            <Trans>pi catalog</Trans>
          ) : (
            <Trans>Claude Code CLI</Trans>
          )}
        </Fact>
        <Fact label={<Trans>Last successful check</Trans>}>
          {catalog.checkedAt === null ? (
            <Trans>Never</Trans>
          ) : (
            <RelativeTime date={new Date(catalog.checkedAt)} />
          )}
        </Fact>
        <Fact label={<Trans>Catalog data</Trans>}>
          <span role="status">
            {pending ? (
              <StateIndicator state="working">
                <Trans>Refreshing</Trans>
              </StateIndicator>
            ) : catalog.checkedAt === null ? (
              <Trans>Bundled</Trans>
            ) : error !== null ? (
              <Trans>Last successful catalog</Trans>
            ) : catalog.source === "pi" ? (
              <Trans>Refreshed and bundled</Trans>
            ) : (
              <Trans>Refreshed</Trans>
            )}
          </span>
        </Fact>
      </Facts>
      {catalog.empty ? (
        <p className="text-sm">
          <Trans>The source returned no models.</Trans>
        </p>
      ) : null}
      {catalog.incomplete.length > 0 || catalog.retained.length > 0 ? (
        <Facts className="grid-cols-1 gap-y-2">
          {catalog.incomplete.length > 0 ? (
            <Fact label={<Trans>Metadata incomplete</Trans>}>
              <ModelIds ids={catalog.incomplete} />
            </Fact>
          ) : null}
          {catalog.retained.length > 0 ? (
            <Fact label={<Trans>Retained for existing selections</Trans>}>
              <ModelIds ids={catalog.retained} />
            </Fact>
          ) : null}
        </Facts>
      ) : null}
      {error === null ? null : (
        <InlineError
          message={<ErrorMessage error={error} />}
          onRetry={onRetry}
          isRetrying={pending}
        />
      )}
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
