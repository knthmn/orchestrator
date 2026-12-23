import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { type ReactNode, useId, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import {
  TRIGGER_HOSTS_MAX,
  TRIGGER_NAME_MAX_LENGTH,
  TRIGGER_NAME_PATTERN,
  TRIGGER_TARGETS_MAX,
  type TriggerDto,
  TriggerHost,
  type TriggerKind,
  type TriggerUpdateInput,
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_BODY_MIN_BYTES,
  WEBHOOK_PURPOSE_MAX_LENGTH,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/trigger.defn";
import type { WebhookProposalDto } from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";
import { slugify } from "@/lib/slugify";

import { formatBytes } from "./formatLimits";
import { hasHidden } from "./hiddenCharacters";
import { keepIssuedKey } from "./issuedKeys";
import { Warning } from "./Notice";
import { ProposalTestPanel } from "./ProposalTestPanel";
import { RejectDialog } from "./RejectDialog";
import { FormRow, RowError, RowHint } from "./Rows";
import {
  readSchedule,
  ScheduleFields,
  useScheduleProblem,
  writeSchedule,
} from "./ScheduleFields";
import {
  findSecretProblem,
  readProposedSecrets,
  boundSigningKey,
  handlerSharedKeys,
  readSecrets,
  readTakeOverSecrets,
  unsavedSecrets,
  writeSecrets,
} from "./secretDraft";
import { SecretFields, secretFieldId } from "./SecretFields";
import {
  readSigning,
  readTakeOverSigning,
  signingProblem,
  writeSigning,
} from "./signingDraft";
import { SigningFields } from "./SigningFields";
import {
  SIGNED_WEBHOOK_STARTER_HANDLER,
  STARTER_HANDLER,
  UNSIGNED_WEBHOOK_STARTER_HANDLER,
} from "./starterHandlers";
import { TestPanel, type TestRequest } from "./TestPanel";
import { UnsavedChangesGuard } from "./UnsavedChangesGuard";
import {
  type FieldKey,
  type FormErrors,
  type SaveError,
  useSaveErrors,
} from "./useSaveErrors";
import { useSecretProblem } from "./useSecretProblem";

const FIELD_ORDER: FieldKey[] = [
  "name",
  "targets",
  "schedule",
  "signing",
  "maxBody",
  "maxRate",
  "content",
  "hosts",
  "secrets",
];
const KILOBYTE = 1024;

function readHosts(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((host) => host.trim().toLowerCase())
        .filter((host) => host !== ""),
    ),
  ];
}

function nameToSlug(name: string): string {
  const trimmed = name.trim();
  return TRIGGER_NAME_PATTERN.test(trimmed) &&
    trimmed.length <= TRIGGER_NAME_MAX_LENGTH
    ? trimmed
    : slugify(trimmed, "", TRIGGER_NAME_MAX_LENGTH);
}

export function TriggerForm({
  trigger,
  kind,
  addKey = false,
  proposal,
  isTakeOver = false,
  onSaved,
  onCancel,
}: {
  trigger?: TriggerDto | undefined;
  kind: TriggerKind;
  addKey?: boolean;
  proposal?: WebhookProposalDto | undefined;
  isTakeOver?: boolean;
  onSaved: (trigger: TriggerDto) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const saveErrors = useSaveErrors();
  const scheduleProblem = useScheduleProblem();
  const formId = useId();
  const isWebhook = kind === "webhook";
  const isNew = trigger === undefined;
  const webhook = trigger?.webhook ?? null;
  const proposed = proposal?.config;
  const settings = webhook ?? proposed;

  const [name, setName] = useState(trigger?.name ?? proposed?.name ?? "");
  const [targetIds, setTargetIds] = useState<string[]>(
    trigger?.targets.map((target) => target.agentId) ??
      proposed?.targetIds ??
      [],
  );
  const [schedule, setSchedule] = useState(() =>
    readSchedule(trigger?.schedule),
  );
  const [chosenContent, setContent] = useState<"message" | "handler">(
    trigger !== undefined && trigger.handler !== null ? "handler" : "message",
  );
  const [message, setMessage] = useState(trigger?.message ?? "");
  const [writtenHandler, setHandler] = useState(
    trigger?.handler ?? proposed?.handler ?? null,
  );
  const [hosts, setHosts] = useState(
    (trigger ?? proposed)?.allowedHosts.join("\n") ?? "",
  );
  const [openedSecrets] = useState(() =>
    proposed !== undefined
      ? readProposedSecrets(proposed.secrets)
      : isTakeOver && trigger !== undefined
        ? readTakeOverSecrets(trigger)
        : readSecrets(trigger),
  );
  const [secrets, setSecrets] = useState(openedSecrets);
  const [purpose, setPurpose] = useState(settings?.purpose ?? "");
  const [signing, setSigning] = useState(() =>
    isTakeOver
      ? readTakeOverSigning(webhook)
      : proposed?.signingKey === false
        ? { mode: "none" as const, value: "", sharedKey: null }
        : readSigning(webhook, addKey),
  );
  const keepsSigning =
    signing.mode === "keep" ||
    (signing.mode === "later" && !isNew && !isTakeOver);
  const signingKey = keepsSigning
    ? boundSigningKey(webhook)
    : signing.mode === "shared"
      ? signing.sharedKey
      : null;
  const [showLimits, setShowLimits] = useState(false);
  const [maxBodyKb, setMaxBodyKb] = useState(
    String((settings?.maxBodyBytes ?? WEBHOOK_BODY_DEFAULT_BYTES) / KILOBYTE),
  );
  const [maxRate, setMaxRate] = useState(
    String(settings?.maxRequestsPerHour ?? WEBHOOK_RATE_DEFAULT_PER_HOUR),
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const [secretError, setSecretError] = useState<string>();
  const [testing, setTesting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [request, setRequest] = useState<TestRequest>("latest");

  const starter = isWebhook
    ? signing.mode === "none"
      ? UNSIGNED_WEBHOOK_STARTER_HANDLER
      : SIGNED_WEBHOOK_STARTER_HANDLER
    : STARTER_HANDLER;
  const handler = writtenHandler ?? starter;
  const content = isWebhook ? "handler" : chosenContent;
  const isHandler = content === "handler";

  const snapshot = JSON.stringify([
    name,
    targetIds,
    schedule,
    content,
    message,
    writtenHandler,
    hosts,
    secrets,
    purpose,
    signing,
    maxBodyKb,
    maxRate,
  ]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = snapshot !== savedSnapshot;

  const fieldId = (key: FieldKey) => `${formId}-${key}`;
  const errorId = (key: FieldKey) => `${formId}-${key}-error`;
  const focusFirst = (found: FormErrors, secretId?: string) => {
    const key = FIELD_ORDER.find((item) => found[item] !== undefined);
    if (key === undefined) return;
    if (key === "maxBody" || key === "maxRate") setShowLimits(true);
    requestAnimationFrame(() => {
      document
        .getElementById(
          secretId === undefined || key !== "secrets"
            ? fieldId(key)
            : secretFieldId(formId, secretId),
        )
        ?.focus();
    });
  };

  const onSuccess = async (
    saved: TriggerDto,
    sent: Pick<TriggerUpdateInput, "webhook">,
  ) => {
    const choice = sent.webhook?.signingSecret;
    if (
      signing.mode === "generate" &&
      choice?.type === "private" &&
      choice.value !== undefined
    )
      keepIssuedKey(saved.id, choice.value);
    setSavedSnapshot(snapshot);
    await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
    if (isWebhook)
      await queryClient.invalidateQueries({
        queryKey: orpc.webhookProposals.key(),
      });
    onSaved(saved);
  };
  const onError = (error: SaveError) => {
    focusFirst(saveErrors(error));
    if (proposal !== undefined)
      void queryClient.invalidateQueries({
        queryKey: orpc.webhookProposals.key(),
      });
  };
  const create = useMutation(
    orpc.triggers.create.mutationOptions({ onSuccess, onError }),
  );
  const update = useMutation<
    TriggerDto,
    SaveError,
    { input: TriggerUpdateInput; addedKeys: string[]; removedKeys: string[] }
  >({
    mutationFn: async ({ input, addedKeys, removedKeys }) => {
      if (addedKeys.length === 0 && removedKeys.length === 0)
        return orpc.triggers.update.call(input);
      const latest = await orpc.triggers.get.call({
        triggerId: input.triggerId,
      });
      const kept = handlerSharedKeys(latest).filter(
        (key) => !removedKeys.includes(key),
      );
      return orpc.triggers.update.call({
        ...input,
        secretKeys: [...new Set([...kept, ...addedKeys])],
      });
    },
    onSuccess: (saved, { input }) => onSuccess(saved, input),
    onError,
  });
  const activate = useMutation(
    orpc.webhookProposals.activate.mutationOptions({ onSuccess, onError }),
  );
  const takeOver = useMutation(
    orpc.webhookProposals.takeOver.mutationOptions({ onSuccess, onError }),
  );
  const save =
    proposal !== undefined
      ? activate
      : isTakeOver
        ? takeOver
        : isNew
          ? create
          : update;
  const shown: FormErrors = { ...saveErrors(save.error), ...errors };
  const describe = (key: FieldKey, hint?: string) => ({
    "aria-invalid": shown[key] === undefined ? undefined : true,
    "aria-describedby":
      [hint, shown[key] === undefined ? undefined : errorId(key)]
        .filter((part) => part !== undefined)
        .join(" ") || undefined,
  });

  const secretProblem = useSecretProblem();

  const slug = nameToSlug(name);
  const hostList = isHandler ? readHosts(hosts) : [];
  const activeAgents = (agents.data?.agents ?? []).filter(
    (agent) => agent.archivedAt === null || targetIds.includes(agent.id),
  );

  const hostError = (): string | undefined => {
    const bad = hostList.find((host) => !TriggerHost.safeParse(host).success);
    if (bad !== undefined)
      return t`${bad} is not a host name. Enter names such as api.github.com, one per line.`;
    const max = TRIGGER_HOSTS_MAX;
    return hostList.length > max ? t`Enter at most ${max} hosts.` : undefined;
  };

  const targetError = (): string | undefined => {
    const max = TRIGGER_TARGETS_MAX;
    return targetIds.length === 0
      ? t`Choose at least one agent.`
      : targetIds.length > max
        ? t`Choose at most ${max} agents.`
        : undefined;
  };

  const submit = (paused: boolean) => {
    if (save.isPending) return;
    const next: FormErrors = {};
    const targets = targetError();
    const badHosts = hostError();
    if (slug === "")
      next.name = t`Enter a name with at least one letter or digit.`;
    if (targets !== undefined) next.targets = targets;
    const written = isWebhook
      ? undefined
      : writeSchedule(schedule, trigger?.schedule);
    if (written !== undefined && "problem" in written)
      next.schedule = scheduleProblem(written.problem);
    const maxBodyBytes = Math.round(Number(maxBodyKb) * KILOBYTE);
    const maxRequestsPerHour = Number(maxRate);
    if (isWebhook) {
      const problem = signingProblem(signing);
      if (problem === "value")
        next.signing = t`Enter a key of 4 to 8,192 characters.`;
      if (problem === "shared") next.signing = t`Choose a shared secret.`;
      if (
        !Number.isFinite(maxBodyBytes) ||
        maxBodyBytes < WEBHOOK_BODY_MIN_BYTES ||
        maxBodyBytes > WEBHOOK_BODY_MAX_BYTES
      )
        next.maxBody = t`Enter a size from 1 to 10240 KB.`;
      if (
        !Number.isInteger(maxRequestsPerHour) ||
        maxRequestsPerHour < 1 ||
        maxRequestsPerHour > WEBHOOK_RATE_MAX_PER_HOUR
      )
        next.maxRate = t`Enter a whole number from 1 to 3600.`;
    }
    if (!isHandler && message.trim() === "")
      next.content = t`Enter the message to send.`;
    if (isHandler && handler.trim() === "")
      next.content = t`Enter the handler code.`;
    if (badHosts !== undefined) next.hosts = badHosts;
    const isSigningKeyShown =
      webhook?.signingKeyGranted === true &&
      keepsSigning &&
      JSON.stringify(secrets) === JSON.stringify(openedSecrets);
    const badSecret = isHandler
      ? findSecretProblem(secrets, isSigningKeyShown ? null : signingKey)
      : undefined;
    if (badSecret !== undefined)
      next.secrets = secretProblem(badSecret.problem);
    setErrors(next);
    setSecretError(badSecret?.id);
    if (Object.keys(next).length > 0) {
      focusFirst(next, badSecret?.id);
      return;
    }
    const signingSecret = isWebhook
      ? writeSigning(signing, isNew || isTakeOver)
      : undefined;
    const { secretKeys, privateSecrets } = writeSecrets(
      isHandler ? secrets : [],
    );
    const fields = {
      name: slug,
      schedule:
        written !== undefined && "schedule" in written
          ? written.schedule
          : null,
      webhook: isWebhook
        ? {
            purpose: purpose.trim(),
            maxBodyBytes,
            maxRequestsPerHour,
            ...(signingSecret === undefined ? {} : { signingSecret }),
          }
        : null,
      targetIds,
      message: isHandler ? null : message.trim(),
      handler: isHandler ? handler : null,
      allowedHosts: hostList,
    };
    const hasPrivateChanges =
      privateSecrets.set.length > 0 || privateSecrets.remove.length > 0;
    if (isWebhook && (proposal !== undefined || isTakeOver)) {
      const reviewed = {
        name: slug,
        targetIds,
        handler,
        allowedHosts: hostList,
        webhook: {
          purpose: purpose.trim(),
          maxBodyBytes,
          maxRequestsPerHour,
          ...(signingSecret === undefined ? {} : { signingSecret }),
        },
        secretKeys,
        ...(hasPrivateChanges ? { privateSecrets } : {}),
      };
      if (proposal !== undefined)
        activate.mutate({
          ...reviewed,
          proposalId: proposal.id,
          revision: proposal.revision,
          ...(paused ? { paused } : {}),
        });
      else if (trigger !== undefined)
        takeOver.mutate({ ...reviewed, triggerId: trigger.id });
      return;
    }
    if (trigger === undefined) {
      create.mutate({
        kind,
        ...fields,
        secretKeys,
        ...(hasPrivateChanges ? { privateSecrets } : {}),
        ...(paused ? { paused } : {}),
      });
      return;
    }
    const openedKeys = writeSecrets(openedSecrets).secretKeys;
    update.mutate({
      input: {
        triggerId: trigger.id,
        ...fields,
        ...(hasPrivateChanges ? { privateSecrets } : {}),
      },
      addedKeys: secretKeys.filter((item) => !openedKeys.includes(item)),
      removedKeys: openedKeys.filter((item) => !secretKeys.includes(item)),
    });
  };

  const failedQuery = [scopes, agents].find(
    (query) => query.isError && query.data === undefined,
  );
  if (failedQuery !== undefined)
    return (
      <ErrorState
        message={t`The form could not be loaded.`}
        onRetry={() => {
          void failedQuery.refetch();
        }}
        isRetrying={failedQuery.isFetching}
      />
    );
  if (scopes.data === undefined || agents.data === undefined)
    return <SkeletonRows label={t`Loading form`} />;

  const typeHint = (
    <Trans>
      Whether a trigger sends a message or runs a handler is chosen when it is
      created. To switch, delete the trigger and create a new one.
    </Trans>
  );
  const withTypeHint = (label: string): ReactNode =>
    isNew || isWebhook ? (
      label
    ) : (
      <span className="inline-flex items-center gap-1">
        {label}
        <InfoHint label={label}>{typeHint}</InfoHint>
      </span>
    );

  const testDraft = () => {
    const next: FormErrors = {};
    const targets = targetError();
    const badHosts = hostError();
    if (targets !== undefined) next.targets = targets;
    if (badHosts !== undefined) next.hosts = badHosts;
    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirst(next);
      return undefined;
    }
    return { handler, targetIds, allowedHosts: hostList };
  };

  const canCreatePaused = isNew && isHandler;
  const size = formatBytes(i18n.locale, Number(maxBodyKb) * KILOBYTE);
  const rate = new Intl.NumberFormat(i18n.locale).format(Number(maxRate));

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      <div className="space-y-5">
        <FormRow label={<Trans>Name</Trans>} htmlFor={fieldId("name")}>
          <Input
            {...describe("name", `${formId}-name-hint`)}
            id={fieldId("name")}
            className="h-9"
            autoComplete="off"
            placeholder={isWebhook ? t`Deploy finished` : t`Daily cleanup`}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {slug === "" || slug === name ? null : (
            <RowHint id={`${formId}-name-hint`}>
              <Trans>
                Agents see <span className="font-mono">{slug}</span>
              </Trans>
            </RowHint>
          )}
          <RowError id={errorId("name")}>{shown.name}</RowError>
        </FormRow>
        <FormRow label={<Trans>Wakes</Trans>} htmlFor={fieldId("targets")}>
          <MultiAgentPicker
            {...describe("targets")}
            variant="field"
            id={fieldId("targets")}
            label={t`Agents to wake`}
            agents={activeAgents}
            scopes={scopes.data.scopes}
            value={targetIds}
            onValueChange={setTargetIds}
          />
          <RowError id={errorId("targets")}>{shown.targets}</RowError>
        </FormRow>
        {isWebhook ? (
          <>
            <FormRow
              label={<Trans>Purpose</Trans>}
              htmlFor={`${formId}-purpose`}
            >
              <Textarea
                id={`${formId}-purpose`}
                rows={1}
                className="min-h-9"
                maxLength={WEBHOOK_PURPOSE_MAX_LENGTH}
                aria-describedby={`${formId}-purpose-hint`}
                value={purpose}
                onChange={(event) => {
                  setPurpose(event.target.value);
                }}
              />
              <RowHint id={`${formId}-purpose-hint`}>
                <Trans>Optional. Agents see it with each request.</Trans>
              </RowHint>
            </FormRow>
            <SigningFields
              id={fieldId("signing")}
              trigger={isTakeOver ? undefined : trigger}
              edited={trigger}
              value={signing}
              onChange={setSigning}
              error={shown.signing}
            />
            <FormRow label={<Trans>Limits</Trans>} isText={!showLimits}>
              {showLimits ? (
                <div className="space-y-2">
                  <label
                    htmlFor={fieldId("maxBody")}
                    className="flex items-center gap-2"
                  >
                    <Input
                      {...describe("maxBody")}
                      id={fieldId("maxBody")}
                      inputMode="numeric"
                      className="h-9 w-24"
                      value={maxBodyKb}
                      onChange={(event) => {
                        setMaxBodyKb(event.target.value);
                      }}
                    />
                    <Trans>KB per request</Trans>
                  </label>
                  <RowError id={errorId("maxBody")}>{shown.maxBody}</RowError>
                  <label
                    htmlFor={fieldId("maxRate")}
                    className="flex items-center gap-2"
                  >
                    <Input
                      {...describe("maxRate")}
                      id={fieldId("maxRate")}
                      inputMode="numeric"
                      className="h-9 w-24"
                      value={maxRate}
                      onChange={(event) => {
                        setMaxRate(event.target.value);
                      }}
                    />
                    <Trans>requests per hour</Trans>
                  </label>
                  <RowError id={errorId("maxRate")}>{shown.maxRate}</RowError>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <Trans>
                      {size} per request, {rate} requests per hour
                    </Trans>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-my-1.5 -me-2.5"
                    aria-label={t`Change limits`}
                    onClick={() => {
                      setShowLimits(true);
                      requestAnimationFrame(() => {
                        document.getElementById(fieldId("maxBody"))?.focus();
                      });
                    }}
                  >
                    <Trans>Change</Trans>
                  </Button>
                </div>
              )}
            </FormRow>
          </>
        ) : (
          <ScheduleFields
            id={fieldId("schedule")}
            value={schedule}
            onChange={setSchedule}
            startsPaused={trigger?.paused === true}
            error={shown.schedule}
          />
        )}
        {isNew && !isWebhook ? (
          <FormRow label={<Trans>Sends</Trans>}>
            <SegmentedControl<"message" | "handler">
              label={t`What it sends`}
              value={content}
              className="h-9 max-sm:flex pointer-coarse:h-auto"
              itemClassName="h-8 max-sm:flex-1"
              options={[
                { value: "message", label: t`Fixed message` },
                { value: "handler", label: t`Handler` },
              ]}
              onChange={setContent}
            />
            <RowHint>
              {isHandler ? (
                <Trans>
                  Code that decides what to send. You cannot switch after
                  creating the trigger.
                </Trans>
              ) : (
                <Trans>
                  The same text every time. You cannot switch after creating the
                  trigger.
                </Trans>
              )}
            </RowHint>
          </FormRow>
        ) : null}
        {isHandler ? null : (
          <FormRow label={withTypeHint(t`Message`)}>
            <Textarea
              {...describe("content")}
              id={fieldId("content")}
              aria-label={t`Message`}
              className="min-h-28"
              value={message}
              onChange={(event) => {
                setMessage(event.target.value);
              }}
            />
            <RowError id={errorId("content")}>{shown.content}</RowError>
          </FormRow>
        )}
      </div>
      {isHandler ? (
        <Section
          title={withTypeHint(t`Handler`)}
          className="border-t pt-5"
          action={
            (isNew && proposal === undefined) || isTakeOver ? undefined : (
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
            )
          }
        >
          <div className="space-y-5">
            <div>
              <Textarea
                {...describe("content")}
                id={fieldId("content")}
                aria-label={t`Handler code`}
                className="max-h-128 font-mono text-xs md:text-xs"
                spellCheck={false}
                value={handler}
                onChange={(event) => {
                  setHandler(event.target.value);
                }}
              />
              {hasHidden(handler) ? (
                <Warning>
                  <Trans>
                    This code contains invisible characters or unusual line
                    breaks, so it can do something other than what it shows.
                  </Trans>
                </Warning>
              ) : null}
              {isWebhook ? (
                <RowHint>
                  <Trans>
                    Agents this webhook wakes can read the code. Put credentials
                    in Secrets.
                  </Trans>
                </RowHint>
              ) : null}
              <RowError id={errorId("content")}>{shown.content}</RowError>
            </div>
            <FormRow
              label={<Trans>Allowed hosts</Trans>}
              htmlFor={fieldId("hosts")}
            >
              <Textarea
                {...describe("hosts", `${formId}-hosts-hint`)}
                id={fieldId("hosts")}
                rows={1}
                placeholder="api.example.com"
                className="min-h-9 font-mono text-xs md:text-xs"
                spellCheck={false}
                value={hosts}
                onChange={(event) => {
                  setHosts(event.target.value);
                }}
              />
              <RowHint id={`${formId}-hosts-hint`}>
                <Trans>
                  One per line. The handler can call only these, over https.
                </Trans>
              </RowHint>
              <RowError id={errorId("hosts")}>{shown.hosts}</RowError>
            </FormRow>
            <SecretFields
              id={fieldId("secrets")}
              formId={formId}
              secrets={secrets}
              onChange={setSecrets}
              signingKey={signingKey}
              error={
                shown.secrets === undefined
                  ? undefined
                  : { id: secretError, text: shown.secrets }
              }
            />
          </div>
        </Section>
      ) : null}
      {testing && trigger !== undefined && isHandler ? (
        <TestPanel
          trigger={trigger}
          draft={testDraft}
          request={request}
          onRequestChange={setRequest}
          warnings={
            <TestWarnings
              trigger={trigger}
              hosts={hostList}
              changes={unsavedSecrets(secrets)}
              isSigningChanged={
                isWebhook && signing.mode !== "keep" && signing.mode !== "later"
              }
            />
          }
        />
      ) : null}
      {testing && proposal !== undefined ? (
        <ProposalTestPanel
          isNew
          draft={() => {
            const draft = testDraft();
            return draft === undefined ? undefined : { ...draft, name: slug };
          }}
        />
      ) : null}
      {shown.other === undefined ? null : (
        <ErrorState
          message={shown.other}
          onRetry={() => {
            submit(
              canCreatePaused &&
                (create.variables?.paused === true ||
                  activate.variables?.paused === true),
            );
          }}
          isRetrying={save.isPending}
        />
      )}
      <UnsavedChangesGuard
        dirty={dirty && !save.isPending}
        isWebhook={isWebhook}
      />
      <div
        className={cn(
          "flex flex-wrap justify-end gap-2 border-t pt-4",
          canCreatePaused &&
            "max-sm:grid max-sm:grid-cols-2 max-sm:*:last:order-first max-sm:*:last:col-span-2",
        )}
      >
        {canCreatePaused && proposal === undefined ? (
          <p className="me-auto self-center text-sm text-muted-foreground max-sm:order-last max-sm:col-span-2">
            <Trans>Create it paused to test it first.</Trans>
          </p>
        ) : null}
        {proposal === undefined ? (
          <Button variant="outline" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              setRejecting(true);
            }}
          >
            <Trans>Reject</Trans>
          </Button>
        )}
        {canCreatePaused ? (
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              submit(true);
            }}
          >
            <Trans>Create paused</Trans>
          </Button>
        ) : null}
        <Button type="submit" isPending={save.isPending}>
          {proposal !== undefined ? (
            <Trans>Activate</Trans>
          ) : isTakeOver ? (
            <Trans>Take over</Trans>
          ) : isNew ? (
            isWebhook ? (
              <Trans>Create webhook</Trans>
            ) : (
              <Trans>Create trigger</Trans>
            )
          ) : (
            <Trans>Save</Trans>
          )}
        </Button>
      </div>
      {rejecting && proposal !== undefined ? (
        <RejectDialog
          proposal={proposal}
          onClose={() => {
            setRejecting(false);
          }}
          onRejected={onCancel}
        />
      ) : null}
    </form>
  );
}

function TestWarnings({
  trigger,
  hosts,
  changes,
  isSigningChanged,
}: {
  trigger: TriggerDto;
  hosts: string[];
  changes: { added: string[]; removed: string[] };
  isSigningChanged: boolean;
}) {
  const hasSecrets =
    trigger.secretKeys.length > 0 || trigger.privateSecrets.length > 0;
  const newHosts = hosts
    .filter((host) => !trigger.allowedHosts.includes(host))
    .join(", ");
  const names = [...new Set([...changes.removed, ...changes.added])].join(", ");
  return (
    <>
      {hasSecrets && newHosts !== "" ? (
        <Warning>
          <Trans>
            The handler can send saved secrets to{" "}
            <span className="font-mono text-xs">{newHosts}</span>, not saved
            yet.
          </Trans>
        </Warning>
      ) : null}
      {names === "" ? null : (
        <Warning>
          <Trans>
            The test uses the saved secrets, without your changes to{" "}
            <span className="font-mono text-xs">{names}</span>.
          </Trans>
        </Warning>
      )}
      {isSigningChanged ? (
        <Warning>
          <Trans>
            The test uses the saved signing key choice, without your change.
          </Trans>
        </Warning>
      ) : null}
    </>
  );
}
