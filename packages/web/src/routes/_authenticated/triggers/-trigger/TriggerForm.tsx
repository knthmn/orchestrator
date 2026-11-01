import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  HANDLER_CPU_LIMIT_MS,
  HANDLER_MEMORY_LIMIT_BYTES,
  HANDLER_WALL_LIMIT_MS,
  TRIGGER_NAME_MAX_LENGTH,
  TRIGGER_NAME_PATTERN,
  type TriggerDto,
  TriggerHost,
  type TriggerSchedule,
} from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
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

const FIELD_ORDER = [
  "name",
  "targets",
  "runAt",
  "cron",
  "timeZone",
  "content",
  "hosts",
] as const;

type FieldKey = (typeof FIELD_ORDER)[number];

type Errors = Partial<Record<FieldKey, string>>;

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function TriggerForm({
  trigger,
  onSaved,
  handler,
  onHandlerChange,
}: {
  trigger?: TriggerDto | undefined;
  onSaved: (trigger: TriggerDto) => void;
  handler: string;
  onHandlerChange: (handler: string) => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const secrets = useQuery(orpc.secrets.list.queryOptions());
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
  const [timeZone, setTimeZone] = useState(
    schedule?.type === "cron" ? schedule.timeZone : browserTimeZone(),
  );
  const [content, setContent] = useState<"message" | "handler">(
    trigger?.handler == null ? "message" : "handler",
  );
  const [message, setMessage] = useState(trigger?.message ?? "");
  const [hosts, setHosts] = useState(trigger?.allowedHosts.join("\n") ?? "");
  const [secretKeys, setSecretKeys] = useState<string[]>(
    trigger?.secretKeys ?? [],
  );
  const [errors, setErrors] = useState<Errors>({});
  const errorIds: Record<FieldKey, string> = {
    name: useId(),
    targets: useId(),
    runAt: useId(),
    cron: useId(),
    timeZone: useId(),
    content: useId(),
    hosts: useId(),
  };
  const ids = {
    targets: useId(),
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
  };

  const initialRunAt = runAtInitial(trigger);
  const snapshot = JSON.stringify([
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
  ]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = snapshot !== savedSnapshot;

  const focusFirst = (found: Errors) => {
    const key = FIELD_ORDER.find((item) => found[item] !== undefined);
    if (key === undefined) return;
    requestAnimationFrame(() => {
      const element =
        key === "targets"
          ? document
              .getElementById(ids.targets)
              ?.querySelector('[role="checkbox"]')
          : document.getElementById(fieldId(key));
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
        case "SECRET_NOT_FOUND": {
          const key = error.data.key;
          serverErrors.other = t`The secret ${key} no longer exists.`;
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
      trigger?.schedule.type === "once" &&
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
    const format = new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return {
      text: describeSchedule(value, {
        locale: i18n.locale,
        timeZone: browserTimeZone(),
      }),
      next: nextRuns(value, 3).map((date) => format.format(date)),
    };
  })();

  const localZone = browserTimeZone();
  const resultShape = "{ messages: [{ to?, text }], state? }";
  const cpuSeconds = HANDLER_CPU_LIMIT_MS / 1000;
  const wallSeconds = HANDLER_WALL_LIMIT_MS / 1000;
  const memoryMb = HANDLER_MEMORY_LIMIT_BYTES / 1024 / 1024;
  const nextList = preview?.next.join(" · ") ?? "";

  const submit = () => {
    const next: Errors = {};
    const trimmedName = name.trim();
    if (
      !TRIGGER_NAME_PATTERN.test(trimmedName) ||
      trimmedName.length > TRIGGER_NAME_MAX_LENGTH
    ) {
      const max = TRIGGER_NAME_MAX_LENGTH;
      next.name = t`Enter a name of at most ${max} lowercase letters, digits and dashes, such as notion-comments.`;
    }
    if (targetIds.length === 0) next.targets = t`Choose at least one agent.`;
    const value = currentSchedule();
    if (kind === "once" && value === undefined) {
      next.runAt = t`Enter the date and time of the run.`;
    }
    if (kind === "cron") {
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
    if (Object.keys(next).length > 0 || value === undefined) {
      focusFirst(next);
      return;
    }
    const fields = {
      name: trimmedName,
      schedule: value,
      targetIds,
      message: content === "message" ? message.trim() : null,
      handler: content === "handler" ? handler : null,
      allowedHosts: hostList,
      secretKeys: content === "handler" ? secretKeys : [],
    };
    if (trigger === undefined) create.mutate(fields);
    else update.mutate({ triggerId: trigger.id, ...fields });
  };

  const activeAgents = (agents.data?.agents ?? []).filter(
    (agent) => agent.archivedAt === null || targetIds.includes(agent.id),
  );

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field data-invalid={shown.name !== undefined}>
        <FieldLabel htmlFor={ids.name}>
          <Trans>Name</Trans>
        </FieldLabel>
        <Input
          id={ids.name}
          value={name}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={shown.name !== undefined}
          aria-describedby={describedBy("name", ids.nameHint)}
          onChange={(event) => {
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

      <FieldSet
        id={ids.targets}
        data-invalid={shown.targets !== undefined}
        aria-describedby={describedBy("targets")}
      >
        <FieldLegend variant="label">
          <Trans>Agents to wake</Trans>
        </FieldLegend>
        <ul className="space-y-2">
          {activeAgents.map((agent) => {
            const agentName = agent.name;
            return (
              <CheckboxItem
                key={agent.id}
                label={
                  agent.archivedAt === null
                    ? agentName
                    : t`${agentName} (archived)`
                }
                checked={targetIds.includes(agent.id)}
                onChange={(checked) => {
                  setTargetIds((current) =>
                    checked
                      ? [...current, agent.id]
                      : current.filter((id) => id !== agent.id),
                  );
                }}
              />
            );
          })}
        </ul>
        {shown.targets === undefined ? null : (
          <FieldError id={errorIds.targets}>{shown.targets}</FieldError>
        )}
      </FieldSet>

      <Field>
        <FieldLabel htmlFor={ids.kind}>
          <Trans>Schedule</Trans>
        </FieldLabel>
        <NativeSelect
          id={ids.kind}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as "once" | "cron");
          }}
        >
          <option value="cron">{t`Repeat on a cron schedule`}</option>
          <option value="once">{t`Run once`}</option>
        </NativeSelect>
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
                setCron(event.target.value);
              }}
            />
            <FieldDescription id={ids.cronHint}>
              <Trans>
                Minute, hour, day of month, month and day of week. For example 0
                9 * * 1-5 runs at 09:00 on weekdays.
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
            <Input
              id={ids.timeZone}
              value={timeZone}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={shown.timeZone !== undefined}
              aria-describedby={describedBy("timeZone")}
              onChange={(event) => {
                setTimeZone(event.target.value);
              }}
            />
            {shown.timeZone === undefined ? null : (
              <FieldError id={errorIds.timeZone}>{shown.timeZone}</FieldError>
            )}
          </Field>
        </>
      )}
      {preview === undefined ? null : (
        <div className="rounded-md border bg-muted/50 px-3 py-2 text-sm">
          <p>{preview.text}</p>
          {preview.next.length === 0 ? null : (
            <p className="text-muted-foreground">
              <Trans>Next runs: {nextList}</Trans>
            </p>
          )}
        </div>
      )}

      <Field>
        <FieldLabel htmlFor={ids.content}>
          <Trans>What it sends</Trans>
        </FieldLabel>
        <NativeSelect
          id={ids.content}
          value={content}
          onChange={(event) => {
            setContent(event.target.value as "message" | "handler");
          }}
        >
          <option value="message">{t`A fixed message`}</option>
          <option value="handler">{t`The messages of a handler`}</option>
        </NativeSelect>
      </Field>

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
                JavaScript that defines async function handle(event, trigger)
                and returns {resultShape}. It runs in a sandbox with{" "}
                {cpuSeconds} second of CPU, {wallSeconds} seconds in total and{" "}
                {memoryMb} MB of memory. fetch() reaches only the allowed hosts.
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
            {(secrets.data?.secrets ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <Trans>No secrets yet. Add them in Settings, Secrets.</Trans>
              </p>
            ) : (
              <ul className="space-y-2">
                {(secrets.data?.secrets ?? []).map((secret) => (
                  <CheckboxItem
                    key={secret.id}
                    label={secret.key}
                    checked={secretKeys.includes(secret.key)}
                    onChange={(checked) => {
                      setSecretKeys((current) =>
                        checked
                          ? [...current, secret.key]
                          : current.filter((key) => key !== secret.key),
                      );
                    }}
                  />
                ))}
              </ul>
            )}
          </FieldSet>
        </>
      )}

      {serverErrors.other === undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {serverErrors.other}
        </p>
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
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <Field orientation="horizontal">
        <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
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
  return trigger?.schedule.type === "once"
    ? toLocalInput(trigger.schedule.runAt)
    : "";
}
