import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { orpc } from "@/lib/orpc";

import { takeIdentityLinkResult } from "./-integrations/identityLinkResult";
import { PeopleList } from "./-integrations/PeopleList";

export const Route = createFileRoute("/_authenticated/settings/people")({
  component: PeoplePage,
  staticData: { crumbs: staticCrumb(msg`People`) },
});

function PeoplePage() {
  const { t } = useLingui();
  const [identityLink] = useState(takeIdentityLinkResult);
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const identities = useQuery(orpc.integrations.identities.queryOptions());
  const queries = [integrations, identities];
  const initialReadFailed = queries.some(
    (query) => query.isError && query.data === undefined,
  );
  const ReadError = initialReadFailed ? ErrorState : InlineError;
  return (
    <div className="space-y-6">
      <PageHeader title={<Trans>People</Trans>} />
      {queries.some((query) => query.isError) ? (
        <ReadError
          message={
            initialReadFailed ? (
              <Trans>People could not be loaded.</Trans>
            ) : (
              <Trans>People could not be refreshed.</Trans>
            )
          }
          isRetrying={queries.some((query) => query.isFetching)}
          onRetry={() => {
            for (const query of queries) void query.refetch();
          }}
        />
      ) : null}
      {integrations.data !== undefined && identities.data !== undefined ? (
        <PeopleList
          integrations={integrations.data.integrations}
          identities={identities.data.identities}
          identityLink={identityLink}
        />
      ) : initialReadFailed ? null : (
        <SkeletonRows variant="prose" label={t`Loading people…`} />
      )}
    </div>
  );
}
