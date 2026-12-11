import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { Page } from "@/components/page/Page";

export function AgentPageStatus({
  failed,
  onRetry,
  isRetrying,
}: {
  failed: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <Page>
      {failed ? (
        <>
          <ErrorState
            message={t`This agent could not be loaded.`}
            onRetry={onRetry}
            isRetrying={isRetrying}
          />
          <Link to="/agents" className="text-sm underline">
            <Trans>Show all agents</Trans>
          </Link>
        </>
      ) : (
        <SkeletonRows rows={4} label={t`Loading the agent`} />
      )}
    </Page>
  );
}
