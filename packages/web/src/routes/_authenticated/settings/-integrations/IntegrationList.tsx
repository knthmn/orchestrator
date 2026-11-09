import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type {
  ExternalIdentityDto,
  IntegrationDto,
  IntegrationHandlerDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { TriggerRunStatus } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";
import { scopeTree } from "@/lib/scopeTree";

import { PeopleList } from "./PeopleList";

export function IntegrationList({
  integrations,
  scopes,
  identities,
}: {
  integrations: IntegrationDto[];
  scopes: ScopeDto[];
  identities: ExternalIdentityDto[];
}) {
  if (integrations.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>No integrations yet.</Trans>
      </p>
    );
  }
  const groups = scopeTree(scopes)
    .map(({ scope }) => ({
      scope,
      items: integrations.filter((item) => item.scopeId === scope.id),
    }))
    .filter((group) => group.items.length > 0);
  return (
    <div className="space-y-6">
      {groups.map(({ scope, items }) => (
        <section key={scope.id} aria-labelledby={`scope-${scope.id}`}>
          <h3 id={`scope-${scope.id}`} className="font-medium">
            {scope.name}
          </h3>
          <ul className="divide-y">
            {items.map((item) => (
              <IntegrationRow key={item.id} integration={item} />
            ))}
          </ul>
        </section>
      ))}
      <PeopleList integrations={integrations} identities={identities} />
    </div>
  );
}

function IntegrationRow({ integration }: { integration: IntegrationDto }) {
  const name = integration.kindName;
  const agentName = integration.agent?.name;
  const key = integration.credential?.key;
  return (
    <li className="space-y-2 py-3">
      <p className="break-words">
        <span className="font-medium">{name}</span>
        {agentName === undefined ? null : (
          <span className="text-sm text-muted-foreground">
            {" · "}
            <Trans>Only for {agentName}</Trans>
          </span>
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {key === undefined ? (
          <Trans>No credential</Trans>
        ) : integration.credential?.valueSet === true ? (
          <Trans>
            Credential <span className="font-mono">{key}</span>
          </Trans>
        ) : (
          <Trans>
            Credential <span className="font-mono">{key}</span>, no value
          </Trans>
        )}
        {integration.credentialDescription === "" ? null : (
          <>
            {" · "}
            {integration.credentialDescription}
          </>
        )}
      </p>
      <UnknownSenders integration={integration} />
      {integration.handlers.length === 0 ? null : (
        <div className="text-sm">
          <p className="font-medium">
            <Trans>Inbound handlers</Trans>
          </p>
          <ul className="space-y-1">
            {integration.handlers.map((handler) => (
              <HandlerRow key={handler.name} handler={handler} />
            ))}
          </ul>
        </div>
      )}
      {integration.tools.length === 0 ? null : (
        <div className="text-sm">
          <p className="font-medium">
            <Trans>Tools</Trans>
          </p>
          <ul className="space-y-1">
            {integration.tools.map((tool) => (
              <li key={tool.name}>
                <span className="font-mono">{tool.name}</span>
                {" · "}
                <span className="text-muted-foreground">
                  {tool.description}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function HandlerRow({ handler }: { handler: IntegrationHandlerDto }) {
  const { i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const status = handler.lastRunStatus;
  const at =
    handler.lastRunAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(handler.lastRunAt);
  return (
    <li className="space-y-0.5">
      <p>
        <span className="font-mono">{handler.name}</span>
        {" · "}
        {handler.type === "webhook" ? (
          <Trans>Webhook</Trans>
        ) : (
          <Trans>Schedule</Trans>
        )}
        {" · "}
        <span className="text-muted-foreground">{handler.purpose}</span>
      </p>
      {handler.webhookUrl === null ? null : (
        <p className="font-mono text-xs break-all text-muted-foreground">
          {handler.webhookUrl}
        </p>
      )}
      <p className="text-muted-foreground">
        {status === null || at === undefined ? (
          <Trans>Not run yet</Trans>
        ) : (
          <LastRun
            at={at}
            status={statusLabel(
              TriggerRunStatus.nullable().catch(null).parse(status),
            )}
          />
        )}
      </p>
    </li>
  );
}

function LastRun({ at, status }: { at: string; status: string }) {
  return (
    <Trans>
      Last run {at}: {status}
    </Trans>
  );
}

function UnknownSenders({ integration }: { integration: IntegrationDto }) {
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
          disabled={save.isPending}
          onCheckedChange={(checked) => {
            save.mutate({ integrationId: integration.id, allow: checked });
          }}
        />
        <FieldLabel htmlFor={id}>
          <Trans>
            Wake the default agent for people not listed under People
          </Trans>
        </FieldLabel>
      </Field>
      {save.isError ? (
        <p role="alert" className="text-destructive">
          <Trans>The setting could not be saved. Try again.</Trans>
        </p>
      ) : null}
    </div>
  );
}
