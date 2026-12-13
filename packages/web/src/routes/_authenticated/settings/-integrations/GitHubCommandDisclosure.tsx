import { Trans } from "@lingui/react/macro";

import type { IntegrationDto } from "@/definitions/integration.defn";

export function GitHubCommandDisclosure({
  mode,
}: {
  mode: IntegrationDto["authMode"];
}) {
  return (
    <>
      <Trans>
        gh and Git share access to all repositories and GitHub permissions
        available to this connection.
      </Trans>{" "}
      {mode === "github_app" ? (
        <Trans>
          GitHub issues a short-lived token for the selected repository.
        </Trans>
      ) : (
        <Trans>The personal access token keeps its full permissions.</Trans>
      )}{" "}
      <Trans>
        A process can still copy the token even when its output is redacted.
      </Trans>
    </>
  );
}
