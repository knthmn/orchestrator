import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";

import { ErrorState } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import type { WebhookProposalDto } from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";

import { AgentLink } from "./AgentLinks";
import { formatBytes } from "./formatLimits";
import { HandlerDiff } from "./HandlerDiff";
import { keepIssuedKey } from "./issuedKeys";
import { Warning } from "./Notice";
import { ProposalAgent } from "./ProposalForm";
import { ProposalTestPanel } from "./ProposalTestPanel";
import { ProposedSecretField } from "./ProposedSecretField";
import { RejectDialog } from "./RejectDialog";
import { Row, RowError, Rows } from "./Rows";
import {
  boundSigningKey,
  findSecretProblem,
  readProposedSecrets,
  writeSecrets,
} from "./secretDraft";
import {
  type SigningDraft,
  signingProblem,
  writeSigning,
} from "./signingDraft";
import { SigningFields } from "./SigningFields";
import { useSaveErrors } from "./useSaveErrors";
import { useSecretProblem } from "./useSecretProblem";

export function ChangeReview({
  trigger,
  proposal,
  onDecided,
}: {
  trigger: TriggerDto;
  proposal: WebhookProposalDto;
  onDecided: (decision: "approved" | "rejected") => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const id = useId();
  const saveErrors = useSaveErrors();
  const secretProblem = useSecretProblem();
  const allSecrets = useQuery(orpc.secrets.list.queryOptions());
  const { config, outdated } = proposal;
  const signingKey = boundSigningKey(trigger.webhook);
  const hasKey = trigger.webhook?.signingState !== "unsigned";
  const present = [
    ...trigger.privateSecrets
      .filter((secret) => secret.purpose === "handler")
      .map((secret) => secret.name),
    ...trigger.secretKeys.filter((key) => key !== signingKey),
  ];
  const kept = config.secrets.filter(({ name }) => present.includes(name));
  const dropsKeyGrant =
    trigger.webhook?.signingKeyGranted === true &&
    (kept.length !== present.length ||
      kept.length !== config.secrets.length ||
      !config.signingKey);
  const needsKey = config.signingKey && !hasKey;
  const [secrets, setSecrets] = useState(() =>
    readProposedSecrets(
      config.secrets.filter(({ name }) => !present.includes(name)),
    ),
  );
  const [signing, setSigning] = useState<SigningDraft>({
    mode: "generate",
    value: "",
    sharedKey: null,
  });
  const usedSigningKey =
    needsKey && signing.mode === "shared" ? signing.sharedKey : signingKey;
  const [secretError, setSecretError] = useState<{
    id: string;
    text: string;
  }>();
  const [signingError, setSigningError] = useState<string>();
  const [testing, setTesting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const newHosts = config.allowedHosts.filter(
    (host) => !trigger.allowedHosts.includes(host),
  );
  const isHandlerChanged =
    config.handler.trim() !== (trigger.handler ?? "").trim();
  const keepsKey = config.signingKey && trigger.webhook?.signingState === "set";
  const showsKept =
    (isHandlerChanged || newHosts.length > 0) && (kept.length > 0 || keepsKey);

  const approve = useMutation(
    orpc.webhookProposals.approve.mutationOptions({
      onSuccess: async (_saved, sent) => {
        const choice = sent.signingSecret;
        if (
          signing.mode === "generate" &&
          choice?.type === "private" &&
          choice.value !== undefined
        )
          keepIssuedKey(trigger.id, choice.value);
        await Promise.all(
          [
            orpc.triggers.key(),
            orpc.secrets.key(),
            orpc.webhookProposals.key(),
          ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        );
        onDecided("approved");
      },
      onError: () => {
        void queryClient.invalidateQueries({
          queryKey: orpc.webhookProposals.key(),
        });
      },
    }),
  );
  const fieldId = (secretId: string) => `${id}-${secretId}`;
  const submit = () => {
    if (approve.isPending) return;
    const badSecret = findSecretProblem(secrets, usedSigningKey);
    const badKey = needsKey ? signingProblem(signing) : undefined;
    setSecretError(
      badSecret === undefined
        ? undefined
        : { id: badSecret.id, text: secretProblem(badSecret.problem) },
    );
    setSigningError(
      badKey === undefined
        ? undefined
        : badKey === "value"
          ? t`Enter a key of 4 to 8,192 characters.`
          : t`Choose a shared secret.`,
    );
    if (badSecret !== undefined || badKey !== undefined) {
      const target =
        badKey === undefined
          ? fieldId(badSecret?.id ?? "")
          : fieldId("signing");
      requestAnimationFrame(() => {
        document.getElementById(target)?.focus();
      });
      return;
    }
    const signingSecret = needsKey ? writeSigning(signing, true) : undefined;
    const { secretKeys, privateSecrets } = writeSecrets(secrets);
    approve.mutate({
      proposalId: proposal.id,
      revision: proposal.revision,
      secretKeys,
      privateSecrets: privateSecrets.set,
      ...(signingSecret === undefined ? {} : { signingSecret }),
    });
  };
  const keptNames = kept.map(({ name }) => name).join(", ");
  const hostNames = newHosts.join(", ");
  const problem = Object.values(saveErrors(approve.error)).join(" ");
  const received = (
    <>
      {keepsKey ? <Trans>the current signing key</Trans> : null}
      {keepsKey && kept.length > 0 ? ", " : null}
      <span className="font-mono text-xs">{keptNames}</span>
    </>
  );
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-5 border-y py-5"
    >
      <div className="space-y-1">
        <h2
          id={`${id}-title`}
          className="flex flex-wrap items-center gap-3 text-heading"
        >
          <Trans>Proposed change</Trans>
          {outdated ? (
            <StateIndicator state="attention">
              <Trans>Outdated</Trans>
            </StateIndicator>
          ) : null}
        </h2>
        <p className="text-sm text-muted-foreground">
          <ProposalAgent agentId={proposal.agentId} />,{" "}
          <RelativeTime date={proposal.proposedAt} />.{" "}
          {outdated ? (
            <Trans>The current version keeps running.</Trans>
          ) : (
            <Trans>The current version keeps running until you approve.</Trans>
          )}
        </p>
      </div>
      {outdated ? (
        <Warning>
          <Trans>
            The webhook changed after this was proposed, so it cannot be
            approved. The agent must propose it again.
          </Trans>
        </Warning>
      ) : null}
      <ChangedRows trigger={trigger} proposal={proposal} present={present} />
      {isHandlerChanged || !outdated ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">
              <Trans>Handler</Trans>
            </h3>
            {outdated ? null : (
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:h-11"
                aria-expanded={testing}
                onClick={() => {
                  setTesting(!testing);
                }}
              >
                {testing ? <Trans>Close test</Trans> : <Trans>Test</Trans>}
              </Button>
            )}
          </div>
          {isHandlerChanged ? (
            <HandlerDiff
              before={trigger.handler ?? ""}
              after={config.handler}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              <Trans>Not changed</Trans>
            </p>
          )}
        </div>
      ) : null}
      {outdated ? null : (
        <>
          {showsKept ? (
            <Warning>
              {hostNames === "" ? (
                <Trans>The new version also receives {received}.</Trans>
              ) : (
                <Trans>
                  The new version also receives {received} and can send it to{" "}
                  <span className="font-mono text-xs">{hostNames}</span>.
                </Trans>
              )}
            </Warning>
          ) : null}
          {dropsKeyGrant ? (
            <Warning>
              <Trans>
                Approving also removes{" "}
                <span className="font-mono text-xs">{signingKey}</span> from the
                secrets of the handler, because it is the signing key.
              </Trans>
            </Warning>
          ) : null}
          {needsKey ? (
            <SigningFields
              isRequired
              id={fieldId("signing")}
              trigger={undefined}
              edited={trigger}
              value={signing}
              onChange={setSigning}
              error={signingError}
            />
          ) : null}
          {secrets.length === 0 ? null : (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">
                {secrets.length === 1 ? (
                  <Trans>New secret</Trans>
                ) : (
                  <Trans>New secrets</Trans>
                )}
              </h3>
              {secrets.map((secret) => {
                const isInvalid = secretError?.id === secret.id;
                const errorId = `${fieldId(secret.id)}-error`;
                return (
                  <div key={secret.id}>
                    <ProposedSecretField
                      fieldId={fieldId(secret.id)}
                      secret={secret}
                      hasShared={
                        secret.name !== usedSigningKey &&
                        allSecrets.data?.secrets.some(
                          ({ key }) => key === secret.name,
                        ) === true
                      }
                      describedBy={isInvalid ? errorId : undefined}
                      onChange={(next) => {
                        setSecrets(
                          secrets.map((item) =>
                            item.id === next.id ? next : item,
                          ),
                        );
                      }}
                    />
                    <RowError id={errorId}>
                      {isInvalid ? secretError.text : undefined}
                    </RowError>
                  </div>
                );
              })}
            </div>
          )}
          {testing ? (
            <ProposalTestPanel
              draft={() => ({ ...config, webhookId: trigger.id })}
            />
          ) : null}
        </>
      )}
      {approve.isError ? (
        <ErrorState
          message={problem}
          onRetry={submit}
          isRetrying={approve.isPending}
        />
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={approve.isPending}
          onClick={() => {
            setRejecting(true);
          }}
        >
          <Trans>Reject</Trans>
        </Button>
        <Button
          disabled={outdated}
          isPending={approve.isPending}
          onClick={submit}
        >
          <Trans>Approve</Trans>
        </Button>
      </div>
      {rejecting ? (
        <RejectDialog
          proposal={proposal}
          onClose={() => {
            setRejecting(false);
          }}
          onRejected={() => {
            onDecided("rejected");
          }}
        />
      ) : null}
    </section>
  );
}

function ChangedRows({
  trigger,
  proposal,
  present,
}: {
  trigger: TriggerDto;
  proposal: WebhookProposalDto;
  present: string[];
}) {
  const { t, i18n } = useLingui();
  const { config } = proposal;
  const { webhook } = trigger;
  if (webhook === null) return null;
  const hasKey = webhook.signingState !== "unsigned";
  const limits = (value: {
    maxBodyBytes: number;
    maxRequestsPerHour: number;
  }) => {
    const size = formatBytes(i18n.locale, value.maxBodyBytes);
    const rate = new Intl.NumberFormat(i18n.locale).format(
      value.maxRequestsPerHour,
    );
    return t`${size} per request, ${rate} requests per hour`;
  };
  const keyText = (has: boolean) =>
    has
      ? t`Has a signing key`
      : t`No signing key: anyone with the address can call it`;
  const none = t`None`;
  const values: { label: ReactNode; before: string; after: string }[] = [
    {
      label: <Trans>Name</Trans>,
      before: trigger.name,
      after: config.name,
    },
    {
      label: <Trans>Purpose</Trans>,
      before: webhook.purpose || none,
      after: config.purpose || none,
    },
    {
      label: <Trans>Signing key</Trans>,
      before: keyText(hasKey),
      after: keyText(config.signingKey),
    },
    {
      label: <Trans>Limits</Trans>,
      before: limits(webhook),
      after: limits(config),
    },
  ];
  const mono = (value: string) => (
    <span className="font-mono text-xs break-all">{value}</span>
  );
  const lists = [
    {
      label: <Trans>Wakes</Trans>,
      before: trigger.targets.map((target) => target.agentId),
      after: config.targetIds,
      show: (agentId: string) => <AgentLink agentId={agentId} />,
    },
    {
      label: <Trans>Allowed hosts</Trans>,
      before: trigger.allowedHosts,
      after: config.allowedHosts,
      show: mono,
    },
    {
      label: <Trans>Secrets</Trans>,
      before: present,
      after: config.secrets.map(({ name }) => name),
      show: mono,
    },
  ];
  return (
    <Rows>
      {values
        .filter(({ before, after }) => before !== after)
        .map(({ label, before, after }, index) => (
          <Row key={`value-${String(index)}`} label={label}>
            <del className="block text-muted-foreground">
              <span className="sr-only">
                <Trans>Current:</Trans>{" "}
              </span>
              {before}
            </del>
            <ins className="block no-underline">
              <span className="sr-only">
                <Trans>Proposed:</Trans>{" "}
              </span>
              {after}
            </ins>
          </Row>
        ))}
      {lists.map(({ label, before, after, show }, index) => {
        const added = after.filter((item) => !before.includes(item));
        const removed = before.filter((item) => !after.includes(item));
        return added.length === 0 && removed.length === 0 ? null : (
          <Row key={`list-${String(index)}`} label={label}>
            <ul className="space-y-1">
              {added.map((item) => (
                <li key={item}>
                  {show(item)}{" "}
                  <span className="text-xs text-muted-foreground">
                    <Trans>New</Trans>
                  </span>
                </li>
              ))}
              {removed.map((item) => (
                <li key={item} className="text-muted-foreground">
                  <del>{show(item)}</del>{" "}
                  <span className="text-xs">
                    <Trans>Removed</Trans>
                  </span>
                </li>
              ))}
            </ul>
          </Row>
        );
      })}
    </Rows>
  );
}
