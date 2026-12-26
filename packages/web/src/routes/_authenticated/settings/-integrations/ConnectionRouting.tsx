import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { InlineError } from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { EventAgentFact } from "./EventAgent";
import { ObjectOwners } from "./ObjectOwners";

export function ConnectionRouting({
  integration,
  scopes,
  editable,
}: {
  integration: IntegrationDto;
  scopes: ScopeDto[];
  editable: boolean;
}) {
  return (
    <div className="space-y-8">
      <Section title={<Trans>Who events wake</Trans>}>
        <div className="space-y-4">
          <Facts>
            <Fact label={<Trans>Event agent</Trans>}>
              <EventAgentFact
                integration={integration}
                scopes={scopes}
                editable={editable}
              />
            </Fact>
          </Facts>
          <UnknownSenders integration={integration} editable={editable} />
        </div>
      </Section>
      <ObjectOwners integrationId={integration.id} />
    </div>
  );
}

function UnknownSenders({
  integration,
  editable,
}: {
  integration: IntegrationDto;
  editable: boolean;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const save = useMutation(
    orpc.integrations.setAllowUnknownSenders.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: orpc.integrations.key() }),
    }),
  );
  return (
    <div className="text-sm">
      <Field orientation="horizontal" className="w-auto">
        <Checkbox
          id={id}
          checked={
            save.isPending
              ? save.variables.allow
              : integration.allowUnknownSenders
          }
          disabled={save.isPending || !editable}
          onCheckedChange={(checked) => {
            save.mutate({ integrationId: integration.id, allow: checked });
          }}
        />
        <FieldLabel htmlFor={id}>
          <Trans>Wake the event agent for unknown senders</Trans>
        </FieldLabel>
      </Field>
      <p className="mt-1 text-muted-foreground">
        <Trans>
          Known senders are the accounts linked in{" "}
          <Link
            to="/settings/people"
            className="text-foreground underline underline-offset-4"
          >
            People
          </Link>
          .
        </Trans>
      </p>
      {save.isError ? (
        <InlineError
          message={<Trans>The setting could not be saved.</Trans>}
          onRetry={() => {
            if (save.variables !== undefined) save.mutate(save.variables);
          }}
          isRetrying={save.isPending}
        />
      ) : null}
    </div>
  );
}
