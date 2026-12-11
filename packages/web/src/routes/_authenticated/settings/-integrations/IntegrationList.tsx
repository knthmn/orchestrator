import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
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

import { IntegrationConfigHistory } from "./IntegrationConfigHistory";
import { PeopleList } from "./PeopleList";

export type IntegrationAction = "edit" | "delete";

export function IntegrationList({
  integrations,
  scopeId,
  scopes,
  identities,
  onAction,
}: {
  integrations: IntegrationDto[];
  scopeId?: string | undefined;
  scopes: ScopeDto[];
  identities: ExternalIdentityDto[];
  onAction: (action: IntegrationAction, integration: IntegrationDto) => void;
}) {
  if (integrations.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          No integrations yet. Create one to connect a scope to a service such
          as Notion.
        </Trans>
      </p>
    );
  }
  const groups = scopeTree(scopes)
    .filter(({ scope }) => scopeId === undefined || scope.id === scopeId)
    .map(({ scope }) => ({
      scope,
      items: integrations.filter((item) => item.scopeId === scope.id),
    }))
    .filter((group) => group.items.length > 0);
  return (
    <div className="space-y-6">
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No integrations in this scope. Its agents use the integration of the
            nearest scope above.
          </Trans>
        </p>
      ) : null}
      {groups.map(({ scope, items }) => (
        <section key={scope.id} aria-labelledby={`scope-${scope.id}`}>
          <h3 id={`scope-${scope.id}`} className="font-medium">
            <ScopeLink scope={scope} />
          </h3>
          <ul className="divide-y">
            {items.map((item) => (
              <IntegrationRow
                key={item.id}
                integration={item}
                onAction={(action) => {
                  onAction(action, item);
                }}
              />
            ))}
          </ul>
        </section>
      ))}
      <PeopleList integrations={integrations} identities={identities} />
    </div>
  );
}

function IntegrationRow({
  integration,
  onAction,
}: {
  integration: IntegrationDto;
  onAction: (action: IntegrationAction) => void;
}) {
  const { t } = useLingui();
  const name = integration.kindName;
  const agentName = integration.agent?.name;
  const key = integration.credential?.key;
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="break-words">
          <span className="font-medium">{name}</span>
          {agentName === undefined ? null : (
            <span className="text-sm text-muted-foreground">
              {" · "}
              <Trans>Only for {agentName}</Trans>
            </span>
          )}
        </p>
        <div className="flex shrink-0 gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label={t`Edit the ${name} integration`}
            data-edit-integration={integration.id}
            onClick={() => {
              onAction("edit");
            }}
          >
            <Trans>Edit</Trans>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t`Delete the ${name} integration`}
            onClick={() => {
              onAction("delete");
            }}
          >
            <Trans>Delete</Trans>
          </Button>
        </div>
      </div>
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
      {integration.signingSecretDescription === null ? null : (
        <SigningSecret
          key={`${integration.signingSecret?.key ?? ""}:${String(integration.signingSecret?.recorded ?? false)}`}
          integration={integration}
        />
      )}
      <UnknownSenders integration={integration} />
      {integration.configFields.map((field) =>
        field.rows.length === 0 ? null : (
          <div key={field.name} className="text-sm">
            <p className="font-medium">{field.label}</p>
            <ul className="space-y-1 text-muted-foreground">
              {field.rows.map((row, index) => (
                <li key={index}>
                  {field.columns
                    .map((column) => row.labels[column.name] ?? "")
                    .join(" · ")}
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
      {integration.hasConfigChanges ? (
        <IntegrationConfigHistory integrationId={integration.id} />
      ) : null}
      {integration.scopeObjects.length === 0 ? null : (
        <div className="text-sm">
          <p className="font-medium">
            <Trans>Owned by scopes</Trans>
          </p>
          <ul className="space-y-1">
            {integration.scopeObjects.map((object) => {
              const scopeName = object.scope.name;
              return (
                <li key={object.objectRef}>
                  <span className="font-mono break-all">
                    {object.objectRef}
                  </span>
                  {" · "}
                  <span className="text-muted-foreground">
                    <Trans>scope {scopeName}</Trans>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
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

function SigningSecret({ integration }: { integration: IntegrationDto }) {
  const { t, i18n } = useLingui();
  const name = integration.kindName;
  const queryClient = useQueryClient();
  const [shown, setShown] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const reset = useMutation(
    orpc.integrations.resetSigningSecret.mutationOptions({
      onSuccess: async () => {
        setConfirming(false);
        setShown(undefined);
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(
              `[data-edit-integration="${integration.id}"]`,
            )
            ?.focus();
        });
      },
    }),
  );
  const ignoredAt =
    integration.signingSecretIgnoredAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(integration.signingSecretIgnoredAt);
  const shared =
    reset.isError &&
    isDefinedError(reset.error) &&
    reset.error.code === "SIGNING_SECRET_SHARED";
  const reveal = useMutation(
    orpc.integrations.revealSigningSecret.mutationOptions({
      onSuccess: ({ value }) => {
        setShown(value);
      },
    }),
  );
  const signing = integration.signingSecret;
  const key = signing?.key;
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      <p>
        {key === undefined ? (
          <Trans>No signing secret</Trans>
        ) : signing?.valueSet === true ? (
          <Trans>
            Signing secret <span className="font-mono">{key}</span>
          </Trans>
        ) : (
          <Trans>
            Signing secret <span className="font-mono">{key}</span>, no value
          </Trans>
        )}
        {" · "}
        {integration.signingSecretDescription}
        {signing?.valueSet === true && signing.recorded ? (
          <>
            {" "}
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              isPending={reveal.isPending}
              aria-label={
                shown === undefined
                  ? t`Show the signing secret of ${name}`
                  : t`Hide the signing secret of ${name}`
              }
              onClick={() => {
                if (shown === undefined) {
                  reveal.mutate({ integrationId: integration.id });
                } else {
                  setShown(undefined);
                }
              }}
            >
              {shown === undefined ? <Trans>Show</Trans> : <Trans>Hide</Trans>}
            </Button>
          </>
        ) : null}
      </p>
      <p role="status" className="font-mono break-all text-foreground">
        {shown}
      </p>
      {reveal.isError ? (
        <p role="alert" className="text-destructive">
          <Trans>The signing secret could not be shown. Try again.</Trans>
        </p>
      ) : null}
      {ignoredAt === undefined ? null : (
        <p className="text-destructive">
          <Trans>
            The service sent a new signing secret on {ignoredAt}. It was
            ignored, because a signing secret is already set, so events signed
            with the new one fail. Reset the signing secret, then send it again
            from the service.
          </Trans>
        </p>
      )}
      {signing?.valueSet === true ? (
        <Button
          variant="outline"
          size="sm"
          aria-label={t`Reset signing secret of ${name}`}
          onClick={() => {
            reset.reset();
            setConfirming(true);
          }}
        >
          <Trans>Reset signing secret</Trans>
        </Button>
      ) : null}
      {confirming && key !== undefined ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(false);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>Reset the signing secret {key}?</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <Trans>
                  Its value is deleted. Events fail until the service sends a
                  new signing secret, which is then stored, or until you enter a
                  value in Settings &gt; Secrets.
                </Trans>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {reset.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {shared ? (
                  <Trans>
                    Another integration uses this secret. Choose another signing
                    secret for this integration first.
                  </Trans>
                ) : (
                  <Trans>It could not be reset. Try again.</Trans>
                )}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Trans>Keep it</Trans>
              </AlertDialogCancel>
              <Button
                variant="destructive"
                isPending={reset.isPending}
                onClick={() => {
                  reset.mutate({ integrationId: integration.id });
                }}
              >
                <Trans>Reset</Trans>
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  );
}
