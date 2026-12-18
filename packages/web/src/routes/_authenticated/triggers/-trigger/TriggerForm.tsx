import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { slugFromName } from "@/components/page/TextField";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RelativeTime } from "@/components/ui/relative-time";
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Textarea } from "@/components/ui/textarea";
import { TimeZonePicker } from "@/components/ui/time-zone-picker";
import {
  HANDLER_CPU_LIMIT_MS,
  HANDLER_MEMORY_LIMIT_BYTES,
  HANDLER_WALL_LIMIT_MS,
  type SigningSecretChoice,
  TRIGGER_NAME_MAX_LENGTH,
  TRIGGER_NAME_PATTERN,
  type TriggerDto,
  TriggerHost,
  type TriggerKind,
  type TriggerSchedule,
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_BODY_MIN_BYTES,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
import { sortedScopes } from "@/lib/scopes";
import {
  browserTimeZone,
  checkSchedule,
  describeSchedule,
  isTimeZone,
  nextRuns,
} from "@/lib/triggerSchedule";

import { UnsavedChangesGuard } from "./UnsavedChangesGuard";

export const STARTER_HANDLER = `async function handle(event, trigger) {
  // event: { type: "schedule", time, scheduledFor }
  // trigger: { name, targets, state, secrets }
  return {
    messages: [{ text: "It is " + event.scheduledFor }],
    state: trigger.state,
  };
}
`;

export const WEBHOOK_STARTER_HANDLER = `async function handle(event, trigger) {
  // event: { type: "webhook", time, request }
  // request: { id, method, query, headers, body, text(), json() }
  // trigger: { name, targets, state, secrets, signingSecret }
  const request = event.request;
  const lines = [request.method + " " + request.query];
  for (const [name, value] of request.headers) lines.push(name + ": " + value);
  lines.push("", request.text().slice(0, 20000));
  return { messages: [{ text: lines.join("\\n") }] };
}
`;

const FIELD_ORDER = [
  "name",
  "targets",
  "runAt",
  "cron",
  "timeZone",
  "maxBody",
  "maxRate",
  "content",
  "hosts",
] as const;

type SigningChoice =
  | "keep"
  | "none"
  | "generate"
  | "user"
  | `existing:${string}`;

type FieldKey = (typeof FIELD_ORDER)[number];

type Errors = Partial<Record<FieldKey, string>>;

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function TriggerForm({
  trigger,
  triggerKind,
  defaultScopeId,
  onSaved,
  handler,
  onHandlerChange,
}: {
  trigger?: TriggerDto | undefined;
  triggerKind: TriggerKind;
  defaultScopeId?: string | undefined;
  onSaved: (trigger: TriggerDto) => void;
  handler: string;
  onHandlerChange: (handler: string) => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const [chosenScopeId, setScopeId] = useState<string>();
  const scopeId =
    trigger?.scopeId ??
    chosenScopeId ??
    defaultScopeId ??
    sortedScopes(scopeList)[0]?.id ??
    "";
  const secretsOf = (id: string) =>
    (secrets.data?.secrets ?? [])
      .filter((secret) =>
        secret.grants.some(
          (grant) =>
            grant.recipient.kind === "scope" && grant.recipient.id === id,
        ),
      )
      .toSorted((a, b) => a.key.localeCompare(b.key));
  const visibleSecrets = secretsOf(scopeId);
  const signingKey = trigger?.webhook?.signingSecretKey ?? null;
  const boundKeys = (trigger?.secretKeys ?? []).filter(
    (key) => key !== signingKey,
  );
  const handlerKeys = [
    ...new Set([...visibleSecrets.map((secret) => secret.key), ...boundKeys]),
  ]
    .filter((key) => key !== signingKey)
    .toSorted();
  const schedule = trigger?.schedule;
  const [name, setName] = useState(trigger?.name ?? "");
  const [targetIds, setTargetIds] = useState<string[]>(
    trigger?.targets.map((target) => target.agentId) ?? [],
  );
  const [kind, setKind] = useState<"once" | "cron">(schedule?.type ?? "cron");
  const [runAt, setRunAt] = useState(() => runAtInitial(trigger));
  const [cron, setCron] = useState(
    schedule?.type === "cron" ? schedule.cron : "0 9 * * 1-5",
  );
  const [customSchedule, setCustomSchedule] = useState(false);
  const [timeZone, setTimeZone] = useState(
    schedule?.type === "cron" ? schedule.timeZone : browserTimeZone(),
  );
  const [chosenContent, setContent] = useState<"message" | "handler">(
    trigger?.handler == null ? "message" : "handler",
  );
  const content = triggerKind === "webhook" ? "handler" : chosenContent;
  const webhook = trigger?.webhook ?? null;
  const [purpose, setPurpose] = useState(webhook?.purpose ?? "");
  const [nameEdited, setNameEdited] = useState(trigger !== undefined);
  const [maxBodyKb, setMaxBodyKb] = useState(
    String((webhook?.maxBodyBytes ?? WEBHOOK_BODY_DEFAULT_BYTES) / 1024),
  );
  const [maxRate, setMaxRate] = useState(
    String(webhook?.maxRequestsPerHour ?? WEBHOOK_RATE_DEFAULT_PER_HOUR),
  );
  const [signing, setSigning] = useState<SigningChoice>(
    trigger === undefined ? "generate" : "keep",
  );
  const [message, setMessage] = useState(trigger?.message ?? "");
  const [hosts, setHosts] = useState(trigger?.allowedHosts.join("\n") ?? "");
  const [secretKeys, setSecretKeys] = useState<string[]>(
    (trigger?.secretKeys ?? []).filter(
      (key) => key !== trigger?.webhook?.signingSecretKey,
    ),
  );
  const [errors, setErrors] = useState<Errors>({});
  const errorIds: Record<FieldKey, string> = {
    name: useId(),
    targets: useId(),
    runAt: useId(),
    cron: useId(),
    timeZone: useId(),
    maxBody: useId(),
    maxRate: useId(),
    content: useId(),
    hosts: useId(),
  };
  const ids = {
    targets: useId(),
    scope: useId(),
    name: useId(),
    nameHint: useId(),
    kind: useId(),
    runAt: useId(),
    runAtHint: useId(),
    cron: useId(),
    cronHint: useId(),
    timeZone: useId(),
    content: useId(),
    message: useId(),
    handler: useId(),
    handlerHint: useId(),
    hosts: useId(),
    hostsHint: useId(),
    purpose: useId(),
    maxBody: useId(),
    maxRate: useId(),
    signing: useId(),
  };

  const initialRunAt = runAtInitial(trigger);
  const snapshot = JSON.stringify([
    trigger?.scopeId ?? chosenScopeId ?? defaultScopeId ?? null,
    name,
    targetIds,
    kind,
    runAt,
    cron,
    timeZone,
    content,
    message,
    hosts,
    secretKeys,
    handler,
    purpose,
    maxBodyKb,
    maxRate,
    signing,
  ]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = snapshot !== savedSnapshot;

  const focusFirst = (found: Errors) => {
    const key = FIELD_ORDER.find((item) => found[item] !== undefined);
    if (key === undefined) return;
    requestAnimationFrame(() => {
      const element = document.getElementById(fieldId(key));
      if (element instanceof HTMLElement) element.focus();
    });
  };

  const fieldId = (key: FieldKey): string => {
    switch (key) {
      case "content":
        return content === "message" ? ids.message : ids.handler;
      case "targets":
        return ids.targets;
      default:
        return ids[key];
    }
  };

  const activeAgents = (agents.data?.agents ?? []).filter(
    (agent) =>
      (agent.archivedAt === null || targetIds.includes(agent.id)) &&
      agent.scopeId === scopeId,
  );

  const describedBy = (key: FieldKey, hint?: string) => {
    const parts = [
      ...(hint === undefined ? [] : [hint]),
      ...(shown[key] === undefined ? [] : [errorIds[key]]),
    ];
    return parts.length === 0 ? undefined : parts.join(" ");
  };

  const onSuccess = async (saved: TriggerDto) => {
    setSavedSnapshot(snapshot);
    await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
    onSaved(saved);
  };
  const onError = (error: SaveError) => {
    focusFirst(serverErrorsOf(error));
  };
  const create = useMutation(
    orpc.triggers.create.mutationOptions({ onSuccess, onError }),
  );
  const update = useMutation(
    orpc.triggers.update.mutationOptions({ onSuccess, onError }),
  );
  const save = trigger === undefined ? create : update;

  function serverErrorsOf(error: SaveError): Errors & { other?: string } {
    const serverErrors: Errors & { other?: string } = {};
    if (isDefinedError(error)) {
      switch (error.code) {
        case "NAME_TAKEN":
          serverErrors.name = t`Another trigger already has this name. Choose another name.`;
          break;
        case "INVALID_HANDLER": {
          const detail = error.data.message;
          serverErrors.content = t`The handler does not load: ${detail}`;
          break;
        }
        case "INVALID_SCHEDULE": {
          const detail = error.data.message;
          serverErrors.cron = t`The cron expression is not valid: ${detail}`;
          break;
        }
        case "INVALID_HOST": {
          const host = error.data.host;
          serverErrors.hosts = t`${host} is not an allowed host. Enter public host names such as api.github.com, without a scheme, path, IP address or internal name.`;
          break;
        }
        case "INVALID_TIME_ZONE":
          serverErrors.timeZone = t`Enter a time zone such as Australia/Sydney or UTC.`;
          break;
        case "RUN_AT_IN_PAST":
          serverErrors.runAt = t`Choose a time in the future.`;
          break;
        case "AGENT_ARCHIVED":
          serverErrors.targets = t`An archived agent cannot be a target. Revive it or remove it.`;
          break;
        case "AGENT_OUTSIDE_SCOPE":
          serverErrors.targets = t`Choose agents of the trigger's scope.`;
          break;
        case "SECRET_NOT_FOUND": {
          const key = error.data.key;
          serverErrors.other = t`The secret ${key} no longer exists.`;
          break;
        }
        case "SECRET_NOT_GRANTED": {
          const key = error.data.key;
          serverErrors.other = t`The secret ${key} is not granted to the trigger's scope.`;
          break;
        }
        case "SECRET_KEY_TAKEN": {
          const key = error.data.key;
          serverErrors.other = t`A secret named ${key} already exists. Rename the webhook or choose that secret.`;
          break;
        }
        default:
          serverErrors.other = t`The trigger could not be saved. Try again.`;
      }
    } else {
      serverErrors.other = t`The trigger could not be saved. Try again.`;
    }
    return serverErrors;
  }
  const serverErrors: Errors & { other?: string } = save.isError
    ? serverErrorsOf(save.error)
    : {};
  const shown: Errors = { ...serverErrors, ...errors };

  const currentSchedule = (): TriggerSchedule | undefined => {
    if (
      kind === "once" &&
      trigger?.schedule?.type === "once" &&
      runAt === initialRunAt
    ) {
      return trigger.schedule;
    }
    if (kind === "once") {
      const date = new Date(runAt);
      return Number.isNaN(date.getTime())
        ? undefined
        : {
            type: "once",
            runAt: date.toISOString(),
            timeZone: browserTimeZone(),
          };
    }
    return { type: "cron", cron: cron.trim(), timeZone: timeZone.trim() };
  };

  const preview = (() => {
    const value = currentSchedule();
    if (value === undefined || checkSchedule(value).type !== "ok") {
      return undefined;
    }
    return {
      text: describeSchedule(value, {
        locale: i18n.locale,
        timeZone: browserTimeZone(),
      }),
      next: nextRuns(value, 3),
    };
  })();

  const localZone = browserTimeZone();
  const resultShape = "{ messages: [{ to?, text }], state? }";
  const cpuSeconds = HANDLER_CPU_LIMIT_MS / 1000;
  const wallSeconds = HANDLER_WALL_LIMIT_MS / 1000;
  const memoryMb = HANDLER_MEMORY_LIMIT_BYTES / 1024 / 1024;

  const allowedTargetIds = targetIds.filter((id) =>
    activeAgents.some((agent) => agent.id === id),
  );

  const submit = () => {
    if (save.isPending) return;
    const next: Errors = {};
    const trimmedName = name.trim();
    if (
      !TRIGGER_NAME_PATTERN.test(trimmedName) ||
      trimmedName.length > TRIGGER_NAME_MAX_LENGTH
    ) {
      const max = TRIGGER_NAME_MAX_LENGTH;
      next.name = t`Enter a name of at most ${max} lowercase letters, digits and dashes, such as notion-comments.`;
    }
    if (allowedTargetIds.length === 0) {
      next.targets = t`Choose at least one agent.`;
    }
    const isSchedule = triggerKind === "schedule";
    const value = isSchedule ? currentSchedule() : undefined;
    if (isSchedule && kind === "once" && value === undefined) {
      next.runAt = t`Enter the date and time of the run.`;
    }
    const bodyBytes = Math.round(Number(maxBodyKb) * 1024);
    const rate = Number(maxRate);
    if (!isSchedule) {
      if (
        !Number.isFinite(bodyBytes) ||
        bodyBytes < WEBHOOK_BODY_MIN_BYTES ||
        bodyBytes > WEBHOOK_BODY_MAX_BYTES
      ) {
        next.maxBody = t`Enter a size from 1 to 10240 KB.`;
      }
      if (
        !Number.isInteger(rate) ||
        rate < 1 ||
        rate > WEBHOOK_RATE_MAX_PER_HOUR
      ) {
        next.maxRate = t`Enter a whole number from 1 to 3600.`;
      }
    }
    if (isSchedule && kind === "cron") {
      if (!isTimeZone(timeZone.trim())) {
        next.timeZone = t`Enter a time zone such as Australia/Sydney or UTC.`;
      } else if (value !== undefined) {
        const checked = checkSchedule(value);
        if (checked.type === "INVALID_SCHEDULE") {
          next.cron =
            checked.problem === "fields"
              ? t`Enter 5 fields: minute, hour, day of month, month and day of week.`
              : checked.problem === "never"
                ? t`This cron expression never runs. Check the day and month.`
                : t`Enter a valid cron expression, such as 0 9 * * 1-5.`;
        }
      }
    }
    if (content === "message" && message.trim() === "") {
      next.content = t`Enter the message to send.`;
    }
    if (content === "handler" && handler.trim() === "") {
      next.content = t`Enter the handler code.`;
    }
    const hostList =
      content === "handler"
        ? hosts
            .split(/[\s,]+/)
            .map((host) => host.trim())
            .filter((host) => host !== "")
        : [];
    const badHost = hostList.find(
      (host) => !TriggerHost.safeParse(host).success,
    );
    if (badHost !== undefined) {
      next.hosts = t`${badHost} is not a host name. Enter names such as api.github.com, one per line.`;
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || (isSchedule && value === undefined)) {
      focusFirst(next);
      return;
    }
    const signingSecret: SigningSecretChoice | undefined =
      signing === "keep"
        ? undefined
        : signing.startsWith("existing:")
          ? { type: "existing", key: signing.slice("existing:".length) }
          : { type: signing as "none" | "generate" | "user" };
    const fields = {
      name: trimmedName,
      schedule: value ?? null,
      webhook: isSchedule
        ? null
        : {
            purpose: purpose.trim(),
            maxBodyBytes: bodyBytes,
            maxRequestsPerHour: rate,
            ...(signingSecret === undefined ? {} : { signingSecret }),
          },
      targetIds: allowedTargetIds,
      message: content === "message" ? message.trim() : null,
      handler: content === "handler" ? handler : null,
      allowedHosts: hostList,
    };
    const selectedKeys =
      content === "handler"
        ? secretKeys.filter((key) => handlerKeys.includes(key))
        : [];
    if (trigger === undefined) {
      create.mutate({
        kind: triggerKind,
        scopeId,
        ...fields,
        secretKeys: selectedKeys,
      });
    } else {
      const grantsChanged =
        selectedKeys.length !== boundKeys.length ||
        selectedKeys.some((key) => !boundKeys.includes(key));
      update.mutate({
        triggerId: trigger.id,
        ...fields,
        ...(grantsChanged ? { secretKeys: selectedKeys } : {}),
      });
    }
  };

  const failedQuery = [scopes, agents, secrets].find((query) => query.isError);
  if (failedQuery !== undefined) {
    return (
      <>
        <ErrorState
          message={t`The trigger form could not be loaded.`}
          onRetry={() => {
            void failedQuery.refetch();
          }}
          isRetrying={failedQuery.isFetching}
        />
        <UnsavedChangesGuard dirty={dirty && !save.isPending} />
      </>
    );
  }
  if (scopes.isPending || agents.isPending || secrets.isPending) {
    return <SkeletonRows label={t`Loading trigger form`} />;
  }

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Section title={t`Trigger`}>
        <div className="space-y-5">
          {trigger === undefined ? (
            <Field>
              <FieldLabel htmlFor={ids.scope}>
                <Trans>Scope</Trans>
              </FieldLabel>
              <ScopePicker
                id={ids.scope}
                value={scopeId}
                scopes={scopeList}
                onValueChange={(next) => {
                  setScopeId(next);
                  setTargetIds((current) =>
                    current.filter((id) => {
                      const agent = agents.data?.agents.find(
                        (candidate) => candidate.id === id,
                      );
                      return agent !== undefined && agent.scopeId === next;
                    }),
                  );
                  setSecretKeys([]);
                  setSigning((current) =>
                    current.startsWith("existing:") ? "generate" : current,
                  );
                }}
              />
              <FieldDescription>
                <Trans>
                  The trigger can wake agents of this scope and use its secrets.
                  It cannot move later.
                </Trans>
              </FieldDescription>
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Scope{" "}
                <ScopeLink
                  scope={scopeList.find((scope) => scope.id === scopeId)}
                />
              </Trans>
            </p>
          )}

          {triggerKind === "webhook" || trigger === undefined ? (
            <Field>
              <FieldLabel htmlFor={ids.purpose}>
                {triggerKind === "webhook" ? (
                  <Trans>Purpose</Trans>
                ) : (
                  <Trans>Name from purpose</Trans>
                )}
              </FieldLabel>
              <Input
                id={ids.purpose}
                value={purpose}
                autoComplete="off"
                aria-describedby={`${ids.purpose}-hint`}
                onChange={(event) => {
                  const next = event.target.value;
                  if (!nameEdited) setName(slugFromName(next, purpose, name));
                  setPurpose(next);
                }}
              />
              <FieldDescription id={`${ids.purpose}-hint`}>
                {triggerKind === "webhook" ? (
                  <Trans>Agents see this purpose with each request.</Trans>
                ) : (
                  <Trans>Used to fill the identifier; not saved.</Trans>
                )}
              </FieldDescription>
            </Field>
          ) : null}

          <Field data-invalid={shown.name !== undefined}>
            <FieldLabel htmlFor={ids.name}>
              <Trans>Identifier</Trans>
            </FieldLabel>
            <Input
              id={ids.name}
              value={name}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={shown.name !== undefined}
              aria-describedby={describedBy("name", ids.nameHint)}
              onChange={(event) => {
                setNameEdited(true);
                setName(event.target.value);
              }}
            />
            <FieldDescription id={ids.nameHint}>
              <Trans>
                Lowercase letters, digits and dashes, such as notion-comments.
                Agents see it in the message.
              </Trans>
            </FieldDescription>
            {shown.name === undefined ? null : (
              <FieldError id={errorIds.name}>{shown.name}</FieldError>
            )}
          </Field>

          <Field
            role="group"
            aria-describedby={describedBy("targets")}
            data-invalid={shown.targets !== undefined}
          >
            <FieldLabel htmlFor={ids.targets}>
              <Trans>Agents to wake</Trans>
            </FieldLabel>
            <MultiAgentPicker
              variant="field"
              id={ids.targets}
              label={t`Agents to wake`}
              agents={activeAgents}
              scopes={scopeList}
              value={targetIds}
              onValueChange={setTargetIds}
              aria-invalid={shown.targets !== undefined}
              aria-describedby={describedBy("targets")}
            />
            {activeAgents.length === 0 ? (
              <FieldDescription>
                <Trans>This scope has no agents.</Trans>
              </FieldDescription>
            ) : null}
            {shown.targets === undefined ? null : (
              <FieldError id={errorIds.targets}>{shown.targets}</FieldError>
            )}
          </Field>
        </div>
      </Section>

      <Section title={triggerKind === "webhook" ? t`Webhook` : t`Schedule`}>
        <div className="space-y-5">
          {triggerKind === "webhook" ? (
            <>
              <Field data-invalid={shown.maxBody !== undefined}>
                <FieldLabel htmlFor={ids.maxBody}>
                  <Trans>Largest body in KB</Trans>
                </FieldLabel>
                <Input
                  id={ids.maxBody}
                  value={maxBodyKb}
                  inputMode="numeric"
                  aria-invalid={shown.maxBody !== undefined}
                  aria-describedby={describedBy("maxBody")}
                  onChange={(event) => {
                    setMaxBodyKb(event.target.value);
                  }}
                />
                {shown.maxBody === undefined ? null : (
                  <FieldError id={errorIds.maxBody}>{shown.maxBody}</FieldError>
                )}
              </Field>
              <Field data-invalid={shown.maxRate !== undefined}>
                <FieldLabel htmlFor={ids.maxRate}>
                  <Trans>Requests per hour</Trans>
                </FieldLabel>
                <Input
                  id={ids.maxRate}
                  value={maxRate}
                  inputMode="numeric"
                  aria-invalid={shown.maxRate !== undefined}
                  aria-describedby={describedBy("maxRate")}
                  onChange={(event) => {
                    setMaxRate(event.target.value);
                  }}
                />
                {shown.maxRate === undefined ? null : (
                  <FieldError id={errorIds.maxRate}>{shown.maxRate}</FieldError>
                )}
              </Field>
              <Field>
                <FieldLabel htmlFor={ids.signing}>
                  <Trans>Signing secret</Trans>
                </FieldLabel>
                <SearchableSelect<SigningChoice>
                  required
                  label={t`Signing secret`}
                  searchPlaceholder={t`Search secrets`}
                  id={ids.signing}
                  value={signing}
                  options={[
                    ...(trigger === undefined
                      ? []
                      : [
                          {
                            value: "keep" as const,
                            label: t`Keep the current setting`,
                          },
                        ]),
                    { value: "generate", label: t`Generate a new secret` },
                    {
                      value: "user",
                      label: t`I will enter it in Settings, Secrets`,
                    },
                    { value: "none", label: t`No signing secret` },
                    ...visibleSecrets.map((secret) => {
                      const secretKey = secret.key;
                      return {
                        value: `existing:${secretKey}` as const,
                        label: t`Use the secret ${secretKey}`,
                      };
                    }),
                  ]}
                  onValueChange={setSigning}
                />
                <FieldDescription>
                  <Trans>
                    The handler reads it as trigger.signingSecret to check
                    signatures. Its value is managed in Settings, Secrets.
                  </Trans>
                </FieldDescription>
              </Field>
            </>
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor={ids.kind}>
                  <Trans>Schedule</Trans>
                </FieldLabel>
                <SearchableSelect
                  search={false}
                  required
                  label={t`Schedule`}
                  id={ids.kind}
                  value={kind}
                  options={[
                    { value: "cron", label: t`Repeat on a cron schedule` },
                    { value: "once", label: t`Run once` },
                  ]}
                  onValueChange={setKind}
                />
              </Field>

              {kind === "once" ? (
                <Field data-invalid={shown.runAt !== undefined}>
                  <FieldLabel htmlFor={ids.runAt}>
                    <Trans>Date and time</Trans>
                  </FieldLabel>
                  <Input
                    id={ids.runAt}
                    type="datetime-local"
                    value={runAt}
                    aria-invalid={shown.runAt !== undefined}
                    aria-describedby={describedBy("runAt", ids.runAtHint)}
                    onChange={(event) => {
                      setRunAt(event.target.value);
                    }}
                  />
                  <FieldDescription id={ids.runAtHint}>
                    <Trans>In your time zone, {localZone}.</Trans>
                  </FieldDescription>
                  {shown.runAt === undefined ? null : (
                    <FieldError id={errorIds.runAt}>{shown.runAt}</FieldError>
                  )}
                </Field>
              ) : (
                <>
                  <Field>
                    <FieldLabel htmlFor={`${ids.cron}-preset`}>
                      <Trans>Repeat</Trans>
                    </FieldLabel>
                    <SearchableSelect
                      search={false}
                      required
                      label={t`Repeat`}
                      id={`${ids.cron}-preset`}
                      value={
                        !customSchedule &&
                        [
                          "0 * * * *",
                          "0 9 * * *",
                          "0 9 * * 1-5",
                          "0 9 * * 1",
                        ].includes(cron)
                          ? cron
                          : "custom"
                      }
                      options={[
                        { value: "0 * * * *", label: t`Every hour` },
                        { value: "0 9 * * *", label: t`Every day at 09:00` },
                        { value: "0 9 * * 1-5", label: t`Weekdays at 09:00` },
                        { value: "0 9 * * 1", label: t`Mondays at 09:00` },
                        { value: "custom", label: t`Custom` },
                      ]}
                      onValueChange={(value) => {
                        setCustomSchedule(value === "custom");
                        if (value !== "custom") setCron(value);
                      }}
                    />
                  </Field>
                  <Field data-invalid={shown.cron !== undefined}>
                    <FieldLabel htmlFor={ids.cron}>
                      <Trans>Cron expression</Trans>
                    </FieldLabel>
                    <Input
                      id={ids.cron}
                      value={cron}
                      className="font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={shown.cron !== undefined}
                      aria-describedby={describedBy("cron", ids.cronHint)}
                      onChange={(event) => {
                        setCustomSchedule(true);
                        setCron(event.target.value);
                      }}
                    />
                    <FieldDescription id={ids.cronHint}>
                      <Trans>
                        Minute, hour, day of month, month and day of week. For
                        example 0 9 * * 1-5 runs at 09:00 on weekdays.
                      </Trans>
                    </FieldDescription>
                    {shown.cron === undefined ? null : (
                      <FieldError id={errorIds.cron}>{shown.cron}</FieldError>
                    )}
                  </Field>
                  <Field data-invalid={shown.timeZone !== undefined}>
                    <FieldLabel htmlFor={ids.timeZone}>
                      <Trans>Time zone</Trans>
                    </FieldLabel>
                    <TimeZonePicker
                      id={ids.timeZone}
                      value={timeZone}
                      onValueChange={setTimeZone}
                      aria-invalid={shown.timeZone !== undefined}
                      aria-describedby={describedBy("timeZone")}
                    />
                    {shown.timeZone === undefined ? null : (
                      <FieldError id={errorIds.timeZone}>
                        {shown.timeZone}
                      </FieldError>
                    )}
                  </Field>
                </>
              )}
              {preview === undefined ? null : (
                <div className="space-y-2 text-sm" aria-live="polite">
                  <p>{preview.text}</p>
                  {preview.next.length === 0 ? null : (
                    <div>
                      <p className="text-muted-foreground">
                        <Trans>Next runs</Trans>
                      </p>
                      <ul className="space-y-1 tabular-nums">
                        {preview.next.map((date, index) => (
                          <li key={index}>
                            <RelativeTime date={date} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </Section>
      <Section title={t`Delivery`}>
        <div className="space-y-5">
          {triggerKind === "schedule" ? (
            <Field>
              <FieldLabel htmlFor={ids.content}>
                <Trans>What it sends</Trans>
              </FieldLabel>
              <SearchableSelect
                search={false}
                required
                label={t`What it sends`}
                id={ids.content}
                value={content}
                options={[
                  { value: "message", label: t`A fixed message` },
                  { value: "handler", label: t`The messages of a handler` },
                ]}
                onValueChange={setContent}
              />
            </Field>
          ) : null}

          {content === "message" ? (
            <Field data-invalid={shown.content !== undefined}>
              <FieldLabel htmlFor={ids.message}>
                <Trans>Message</Trans>
              </FieldLabel>
              <Textarea
                id={ids.message}
                value={message}
                rows={4}
                aria-invalid={shown.content !== undefined}
                aria-describedby={describedBy("content")}
                onChange={(event) => {
                  setMessage(event.target.value);
                }}
              />
              {shown.content === undefined ? null : (
                <FieldError id={errorIds.content}>{shown.content}</FieldError>
              )}
            </Field>
          ) : (
            <>
              <Field data-invalid={shown.content !== undefined}>
                <FieldLabel htmlFor={ids.handler}>
                  <Trans>Handler</Trans>
                </FieldLabel>
                <Textarea
                  id={ids.handler}
                  value={handler}
                  rows={14}
                  className="font-mono text-sm"
                  spellCheck={false}
                  aria-invalid={shown.content !== undefined}
                  aria-describedby={describedBy("content", ids.handlerHint)}
                  onChange={(event) => {
                    onHandlerChange(event.target.value);
                  }}
                />
                <FieldDescription id={ids.handlerHint}>
                  <Trans>
                    JavaScript that defines async function handle(event,
                    trigger) and returns {resultShape}. It runs in a sandbox
                    with {cpuSeconds} second of CPU, {wallSeconds} seconds in
                    total and {memoryMb} MB of memory. fetch() reaches only the
                    allowed hosts.
                  </Trans>
                </FieldDescription>
                {shown.content === undefined ? null : (
                  <FieldError id={errorIds.content}>{shown.content}</FieldError>
                )}
              </Field>
              <Field data-invalid={shown.hosts !== undefined}>
                <FieldLabel htmlFor={ids.hosts}>
                  <Trans>Allowed hosts</Trans>
                </FieldLabel>
                <Textarea
                  id={ids.hosts}
                  value={hosts}
                  rows={3}
                  className="font-mono text-sm"
                  spellCheck={false}
                  aria-invalid={shown.hosts !== undefined}
                  aria-describedby={describedBy("hosts", ids.hostsHint)}
                  onChange={(event) => {
                    setHosts(event.target.value);
                  }}
                />
                <FieldDescription id={ids.hostsHint}>
                  <Trans>
                    One host name per line, such as api.github.com. Only https.
                  </Trans>
                </FieldDescription>
                {shown.hosts === undefined ? null : (
                  <FieldError id={errorIds.hosts}>{shown.hosts}</FieldError>
                )}
              </Field>
              <FieldSet>
                <FieldLegend variant="label">
                  <Trans>Secrets the handler can read</Trans>
                </FieldLegend>
                {handlerKeys.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    <Trans>
                      No secrets yet. Add them in Settings, Secrets.
                    </Trans>
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {handlerKeys.map((key) => (
                      <CheckboxItem
                        key={key}
                        label={key}
                        description={
                          visibleSecrets.some((secret) => secret.key === key)
                            ? undefined
                            : t`Not granted to this scope, so the handler cannot read it. Clear it or grant the secret to the scope.`
                        }
                        checked={secretKeys.includes(key)}
                        onChange={(checked) => {
                          setSecretKeys((current) =>
                            checked
                              ? [...current, key]
                              : current.filter((existing) => existing !== key),
                          );
                        }}
                      />
                    ))}
                  </ul>
                )}
              </FieldSet>
            </>
          )}
        </div>
      </Section>
      {serverErrors.other === undefined ? null : (
        <ErrorState
          message={serverErrors.other}
          onRetry={submit}
          isRetrying={save.isPending}
        />
      )}
      <UnsavedChangesGuard dirty={dirty && !save.isPending} />
      <Button type="submit" isPending={save.isPending}>
        {trigger === undefined ? (
          <Trans>Create trigger</Trans>
        ) : (
          <Trans>Save trigger</Trans>
        )}
      </Button>
    </form>
  );
}

function CheckboxItem({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <Field orientation="horizontal">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={onChange}
          aria-describedby={
            description === undefined ? undefined : `${id}-hint`
          }
        />
        <FieldContent>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          {description === undefined ? null : (
            <FieldDescription id={`${id}-hint`}>{description}</FieldDescription>
          )}
        </FieldContent>
      </Field>
    </li>
  );
}

type SaveError = Parameters<
  NonNullable<
    NonNullable<
      Parameters<typeof orpc.triggers.create.mutationOptions>[0]
    >["onError"]
  >
>[0];

function runAtInitial(trigger: TriggerDto | undefined): string {
  return trigger?.schedule?.type === "once"
    ? toLocalInput(trigger.schedule.runAt)
    : "";
}
