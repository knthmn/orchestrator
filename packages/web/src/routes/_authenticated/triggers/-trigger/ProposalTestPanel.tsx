import { Trans } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { PlayIcon } from "lucide-react";

import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import type { ProposalTestInput } from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";

import { TestOutcome } from "./TestPanel";

export function ProposalTestPanel({
  isNew = false,
  draft,
}: {
  isNew?: boolean;
  draft: () => ProposalTestInput | undefined;
}) {
  const test = useMutation(orpc.webhookProposals.test.mutationOptions());
  const run = () => {
    if (test.isPending) return;
    const input = draft();
    if (input !== undefined) test.mutate(input);
  };
  return (
    <Section title={<Trans>Test</Trans>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          <Trans>
            Wakes nobody and saves nothing. Its web requests are real. It sends
            an empty JSON request without secrets, signing key or saved state,
            so code that needs them fails here.
          </Trans>
          {isNew ? (
            <>
              {" "}
              <Trans>For a full test, create the webhook paused.</Trans>
            </>
          ) : null}
        </p>
        <Button variant="outline" isPending={test.isPending} onClick={run}>
          <PlayIcon aria-hidden />
          <Trans>Run test</Trans>
        </Button>
        <TestOutcome test={test} onRetry={run} />
      </div>
    </Section>
  );
}
