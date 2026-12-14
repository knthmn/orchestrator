import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { Fact, Facts } from "@/components/page/Facts";
import { InlineError } from "@/components/page/ListStates";
import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { StateIndicator } from "@/components/page/StateIndicator";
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
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  IntegrationDto,
  IntegrationHandlerDto,
} from "@/definitions/integration.defn";
import { TriggerRunStatus } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { client, orpc } from "@/lib/orpc";

import { IntegrationConfigHistory } from "./IntegrationConfigHistory";
import { IntegrationDisclosure } from "./IntegrationDisclosure";

export type IntegrationAction = "edit" | "delete";

export function IntegrationDetail({
  integration,
  onAction,
}: {
  integration: IntegrationDto;
  onAction: (action: IntegrationAction) => void;
}) {
  const { t } = useLingui();
  const name = integration.name;
  const agentName = integration.agent?.name;

  return (
    <section
      aria-label={t`Connection details`}
      className="space-y-3 py-4"
      data-integration-id={integration.id}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <h2 className="text-heading">
          <Trans>Connection details</Trans>
        </h2>
        <ActionsMenu label={t`Actions for the ${name} integration`}>
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              onAction("delete");
            }}
          >
            <Trans>Delete</Trans>
          </DropdownMenuItem>
        </ActionsMenu>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {integration.signingSecretDescription === null ||
        integration.signingSecret?.valueSet === true ? null : (
          <StateIndicator state="attention">
            <Trans>Missing signing secret</Trans>
          </StateIndicator>
        )}
        {integration.signingSecretIgnoredAt === null ? null : (
          <StateIndicator state="attention">
            <Trans>New signing secret ignored</Trans>
          </StateIndicator>
        )}
      </div>
      <Facts>
        {integration.credential?.valueSet ? (
          <Fact label={<Trans>Credential</Trans>}>
            <Trans>Set</Trans>
          </Fact>
        ) : null}
        <Fact label={<Trans>Unlisted senders</Trans>}>
          {integration.allowUnknownSenders ? (
            <Trans>Wake default agent</Trans>
          ) : (
            <Trans>Ignored</Trans>
          )}
        </Fact>
        {integration.tools.length === 0 ? null : (
          <Fact label={<Trans>Tools</Trans>}>{integration.tools.length}</Fact>
        )}
        {agentName === undefined || integration.agent === null ? null : (
          <Fact label={<Trans>Only for agent</Trans>}>
            <Link
              to="/agents/$agentId"
              params={{ agentId: integration.agent.id }}
              className="underline underline-offset-2"
            >
              {agentName}
            </Link>
          </Fact>
        )}
      </Facts>
      {integration.handlers.length === 0 ? null : (
        <ul className="space-y-2">
          {integration.handlers.map((handler) => (
            <HandlerRow key={handler.name} handler={handler} />
          ))}
        </ul>
      )}
      <IntegrationDisclosure title={<Trans>Connection and routing</Trans>}>
        {integration.credentialDescription === "" ? null : (
          <p className="max-w-prose text-sm text-muted-foreground">
            {integration.credentialDescription}
          </p>
        )}
        {integration.signingSecretDescription === null ? null : (
          <SigningSecret
            key={`${integration.id}:${String(integration.signingSecret?.recorded ?? false)}`}
            integration={integration}
          />
        )}
        <UnknownSenders integration={integration} />
      </IntegrationDisclosure>
      {integration.configFields.some((field) => field.rows.length > 0) ||
      integration.scopeObjects.length > 0 ? (
        <IntegrationDisclosure
          title={<Trans>Configuration and ownership</Trans>}
        >
          {integration.configFields.map((field) =>
            field.rows.length === 0 ? null : (
              <div key={field.name} className="text-sm">
                <p className="font-medium">{field.label}</p>
                <ul className="space-y-1 text-muted-foreground">
                  {field.rows.map((row, index) => (
                    <li key={index}>
                      <Facts>
                        {field.columns.map((column) => (
                          <Fact key={column.name} label={column.label}>
                            {row.labels[column.name] ?? ""}
                          </Fact>
                        ))}
                      </Facts>
                    </li>
                  ))}
                </ul>
              </div>
            ),
          )}
          {integration.scopeObjects.length === 0 ? null : (
            <RelatedRecordsSummary
              title={t`Objects owned by scopes`}
              maxVisible={0}
              summary={
                <Plural
                  value={integration.scopeObjects.length}
                  one="# owned object"
                  other="# owned objects"
                />
              }
              items={integration.scopeObjects
                .toSorted(
                  (a, b) =>
                    a.scope.name.localeCompare(b.scope.name) ||
                    a.objectRef.localeCompare(b.objectRef),
                )
                .map((object) => ({
                  id: object.objectRef,
                  label: object.objectRef,
                  group: {
                    id: object.scope.id,
                    label: <ScopeLink scope={object.scope} />,
                    searchText: object.scope.name,
                  },
                }))}
            />
          )}
        </IntegrationDisclosure>
      ) : null}
      {integration.hasConfigChanges ? (
        <IntegrationConfigHistory integrationId={integration.id} />
      ) : null}
      {integration.handlers.length === 0 &&
      integration.tools.length === 0 ? null : (
        <IntegrationDisclosure title={<Trans>Technical details</Trans>}>
          {integration.handlers.length === 0 ? null : (
            <div className="space-y-2 text-sm">
              <p className="font-medium">
                <Trans>Inbound handlers</Trans>
              </p>
              {integration.handlers.map((handler) => (
                <div key={handler.name} className="space-y-1">
                  <p className="font-mono break-words">{handler.name}</p>
                  <Facts>
                    <Fact label={<Trans>Type</Trans>}>
                      {handler.type === "webhook" ? (
                        <Trans>Webhook</Trans>
                      ) : (
                        <Trans>Schedule</Trans>
                      )}
                    </Fact>
                  </Facts>
                  <p className="text-muted-foreground">{handler.purpose}</p>
                  {handler.webhookUrl === null ? null : (
                    <p className="font-mono text-xs break-all">
                      {handler.webhookUrl}
                    </p>
                  )}
                </div>
              ))}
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
                    <p className="text-muted-foreground">{tool.description}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </IntegrationDisclosure>
      )}
    </section>
  );
}

function HandlerRow({ handler }: { handler: IntegrationHandlerDto }) {
  const statusLabel = useRunStatusLabel();
  const status = handler.lastRunStatus;
  return (
    <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="font-mono break-words">{handler.name}</span>
      <span>
        {handler.paused ? <Trans>Paused</Trans> : <Trans>Active</Trans>}
      </span>
      <span>
        <Trans>Last run</Trans>{" "}
        {handler.lastRunAt === null ? (
          <Trans>Not run yet</Trans>
        ) : (
          <RelativeTime date={handler.lastRunAt} />
        )}
      </span>
      {status === null ? null : (
        <StateIndicator
          state={
            status === "failed"
              ? "failed"
              : status === "pending"
                ? "working"
                : "quiet"
          }
        >
          {statusLabel(TriggerRunStatus.nullable().catch(null).parse(status))}
        </StateIndicator>
      )}
    </li>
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

function SigningSecret({ integration }: { integration: IntegrationDto }) {
  const { t } = useLingui();
  const name = integration.name;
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
              `[data-integration-id="${integration.id}"] button[aria-haspopup="menu"]`,
            )
            ?.focus();
        });
      },
    }),
  );
  const reveal = useMutation({
    mutationFn: async () => {
      const { value } = await client.integrations.revealSigningSecret({
        integrationId: integration.id,
      });
      setShown(value);
    },
    gcTime: 0,
    retry: false,
  });
  const signing = integration.signingSecret;

  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      <Facts>
        <Fact label={<Trans>Signing secret</Trans>}>
          {signing?.valueSet ? <Trans>Set</Trans> : <Trans>Not set</Trans>}
          <p className="text-xs text-muted-foreground">
            {integration.signingSecretDescription}
          </p>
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
                    reveal.mutate();
                  } else {
                    setShown(undefined);
                  }
                }}
              >
                {shown === undefined ? (
                  <Trans>Show</Trans>
                ) : (
                  <Trans>Hide</Trans>
                )}
              </Button>
            </>
          ) : null}
        </Fact>
      </Facts>
      <p role="status" className="font-mono break-all text-foreground">
        {shown}
      </p>
      {reveal.isError ? (
        <InlineError
          message={<Trans>The signing secret could not be shown.</Trans>}
          onRetry={() => {
            reveal.mutate();
          }}
          isRetrying={reveal.isPending}
        />
      ) : null}
      {integration.signingSecretIgnoredAt === null ? null : (
        <div className="space-y-1">
          <StateIndicator state="attention">
            <Trans>New signing secret ignored</Trans>
          </StateIndicator>
          <p>
            <Trans>
              The service sent a new signing secret on{" "}
              <RelativeTime date={integration.signingSecretIgnoredAt} />. Events
              signed with the new secret fail. Reset the signing secret, then
              send it again from the service.
            </Trans>
          </p>
        </div>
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
      {confirming ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(false);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>Reset the signing secret for {name}?</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                {integration.kind === "notion" ? (
                  <Trans>
                    Its value is deleted. Events fail until you verify the
                    subscription again in Notion.
                  </Trans>
                ) : (
                  <Trans>
                    Its value is deleted. Events fail until you enter a
                    replacement signing secret for this connection.
                  </Trans>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {reset.isError ? (
              <p role="alert" className="text-sm text-destructive">
                <Trans>It could not be reset. Try again.</Trans>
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
