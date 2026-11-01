import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

export function AgentPageStatus({ failed }: { failed: boolean }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 text-sm text-muted-foreground">
      {failed ? (
        <p role="alert">
          <Trans>
            This agent could not be loaded. It may not exist.{" "}
            <Link to="/agents" className="underline">
              Show all agents
            </Link>
          </Trans>
        </p>
      ) : (
        <p role="status">
          <Trans>Loading the agent</Trans>
        </p>
      )}
    </div>
  );
}
