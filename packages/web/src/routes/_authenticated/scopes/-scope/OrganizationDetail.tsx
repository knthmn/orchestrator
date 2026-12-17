import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { orpc } from "@/lib/orpc";

import { TextSection } from "./ScopeInstructions";

export function OrganizationDetail({
  onEdit,
}: {
  onEdit: (instructions: string) => void;
}) {
  const { t } = useLingui();
  const organization = useQuery(orpc.scopes.organization.queryOptions());
  return (
    <div className="space-y-6">
      <PageHeader
        title={<Trans>Organization</Trans>}
        headingProps={{ tabIndex: -1, id: "scope-heading" }}
      />
      {organization.isPending ? (
        <SkeletonRows label={t`Loading the organization instructions`} />
      ) : organization.isError ? (
        <ErrorState
          message={
            <Trans>The organization instructions could not be loaded.</Trans>
          }
          onRetry={() => {
            void organization.refetch();
          }}
          isRetrying={organization.isFetching}
        />
      ) : (
        <TextSection
          id="organization-instructions"
          title={<Trans>Instructions</Trans>}
          edit={<Trans>Edit instructions</Trans>}
          text={organization.data.instructions}
          empty={<Trans>No instructions.</Trans>}
          note={
            <Trans>
              Every agent gets these first, before the instructions and trust
              policy of its scope.
            </Trans>
          }
          onEdit={() => {
            onEdit(organization.data.instructions);
          }}
        />
      )}
    </div>
  );
}
