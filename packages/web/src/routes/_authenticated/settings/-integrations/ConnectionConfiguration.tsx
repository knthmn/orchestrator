import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { InlineError } from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { client } from "@/lib/orpc";

import { AccountConfiguration } from "./AccountConnection";
import type { ConnectionAction } from "./connectionTabs";
import { CopyValue } from "./CopyValue";
import { InboundMail } from "./InboundMail";
import { IntegrationConfigHistory } from "./IntegrationConfigHistory";

const toolsShown = 5;

export function ConnectionConfiguration({
  integration,
  onAction,
}: {
  integration: IntegrationDto;
  onAction: (action: ConnectionAction) => void;
}) {
  const { t } = useLingui();
  const { account } = integration;
  const webhooks = integration.handlers.filter(
    (handler) => handler.webhookUrl !== null,
  );
  return (
    <div className="space-y-8">
      {account === null ? (
        <Credentials integration={integration} onAction={onAction} />
      ) : (
        <>
          <AccountConfiguration integration={integration} account={account} />
          <InboundMail integration={integration} account={account} />
        </>
      )}
      {webhooks.length === 0 ? null : (
        <Section title={<Trans>Webhook address</Trans>}>
          <ul className="space-y-3">
            {webhooks.map((handler) => (
              <li key={handler.name}>
                <CopyValue
                  label={t`webhook address`}
                  value={handler.webhookUrl ?? ""}
                />
                <p className="text-sm text-muted-foreground">
                  {handler.purpose}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <ProviderSettings integration={integration} />
      {integration.tools.length === 0 ? null : (
        <Tools tools={integration.tools} />
      )}
      <Section title={<Trans>Connection ID</Trans>}>
        <CopyValue label={t`connection ID`} value={integration.id} />
      </Section>
    </div>
  );
}

function Credentials({
  integration,
  onAction,
}: {
  integration: IntegrationDto;
  onAction: (action: ConnectionAction) => void;
}) {
  const credentialType: ReactNode =
    integration.kind === "github" ? (
      integration.authMode === "github_app" ? (
        <Trans>GitHub App</Trans>
      ) : (
        <Trans>GitHub personal access token</Trans>
      )
    ) : integration.kind === "notion" ? (
      <Trans>Notion internal connection</Trans>
    ) : integration.kind === "gitlab" ? (
      <Trans>GitLab access token</Trans>
    ) : integration.kind === "plane" ? (
      <Trans>Plane personal access token</Trans>
    ) : (
      integration.kindName
    );
  return (
    <Section title={<Trans>Credentials</Trans>}>
      <Facts>
        <Fact label={<Trans>Credential</Trans>}>
          {integration.credential?.valueSet === true ? (
            credentialType
          ) : (
            <StateIndicator state="attention">
              <Trans>Missing</Trans>
            </StateIndicator>
          )}
          {integration.credentialDescription === "" ? null : (
            <p className="text-xs text-muted-foreground">
              {integration.credentialDescription}
            </p>
          )}
        </Fact>
        {integration.signingSecretDescription === null ? null : (
          <SigningSecret
            key={`${integration.id}:${String(integration.signingSecret?.recorded ?? false)}`}
            integration={integration}
            onAction={onAction}
          />
        )}
      </Facts>
    </Section>
  );
}

function SigningSecret({
  integration,
  onAction,
}: {
  integration: IntegrationDto;
  onAction: (action: ConnectionAction) => void;
}) {
  const { t } = useLingui();
  const [shown, setShown] = useState<string>();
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
  const set = signing?.valueSet === true;
  return (
    <Fact label={<Trans>Signing secret</Trans>}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {set ? (
          <Trans>Set</Trans>
        ) : (
          <StateIndicator state="attention">
            <Trans>Missing</Trans>
          </StateIndicator>
        )}
        {set && signing.recorded ? (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            isPending={reveal.isPending}
            aria-label={
              shown === undefined
                ? t`Show signing secret`
                : t`Hide signing secret`
            }
            onClick={() => {
              if (shown === undefined) reveal.mutate();
              else setShown(undefined);
            }}
          >
            {shown === undefined ? <Trans>Show</Trans> : <Trans>Hide</Trans>}
          </Button>
        ) : null}
        {set ? (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            aria-label={t`Reset signing secret`}
            onClick={() => {
              onAction("reset-signing-secret");
            }}
          >
            <Trans>Reset</Trans>
          </Button>
        ) : integration.kind === "notion" ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onAction("edit");
            }}
          >
            <Trans>Add signing secret</Trans>
          </Button>
        )}
      </span>
      <p role="status" className="font-mono text-xs break-all">
        {shown}
      </p>
      <p className="text-xs text-muted-foreground">
        {integration.signingSecretDescription}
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
    </Fact>
  );
}

function ProviderSettings({ integration }: { integration: IntegrationDto }) {
  const fields = integration.configFields.filter(
    (field) => field.rows.length > 0,
  );
  if (fields.length === 0 && !integration.hasConfigChanges) return null;
  return (
    <Section title={<Trans>Settings</Trans>}>
      <div className="space-y-4">
        {fields.map((field) => (
          <div key={field.name} className="space-y-2 text-sm">
            <h3 className="font-medium">{field.label}</h3>
            <ul className="space-y-2">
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
        ))}
        {integration.hasConfigChanges ? (
          <IntegrationConfigHistory integrationId={integration.id} />
        ) : null}
      </div>
    </Section>
  );
}

function Tools({ tools }: { tools: IntegrationDto["tools"] }) {
  const [all, setAll] = useState(false);
  const visible = all ? tools : tools.slice(0, toolsShown);
  return (
    <Section title={<Trans>Available tools</Trans>} count={tools.length}>
      <ul className="divide-y border-y text-sm">
        {visible.map((tool) => (
          <li key={tool.name} className="py-2">
            <span className="font-mono text-xs break-all">{tool.name}</span>
            <p className="text-muted-foreground">{tool.description}</p>
          </li>
        ))}
      </ul>
      {tools.length <= toolsShown ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          aria-expanded={all}
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? <Trans>Show fewer</Trans> : <Trans>Show all</Trans>}
        </Button>
      )}
    </Section>
  );
}
