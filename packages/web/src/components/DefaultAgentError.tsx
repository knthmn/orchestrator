import { Trans } from "@lingui/react/macro";

export function DefaultAgentError({ scope }: { scope: string }) {
  return (
    <Trans>
      The agent is the default agent of {scope}. Set another default agent on
      the Scopes page first.
    </Trans>
  );
}
