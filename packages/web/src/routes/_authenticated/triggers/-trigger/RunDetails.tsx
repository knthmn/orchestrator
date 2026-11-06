import { Trans, useLingui } from "@lingui/react/macro";

import type {
  TriggerLogEntry,
  TriggerMessage,
  TriggerResponse,
  TriggerRunStatus,
} from "@/definitions/trigger.defn";

export function useRunStatusLabel() {
  const { t } = useLingui();
  return (status: TriggerRunStatus | null): string => {
    switch (status) {
      case "pending":
        return t`Delivering`;
      case "delivered":
        return t`Delivered`;
      case "empty":
        return t`No messages`;
      case "skipped":
        return t`Skipped, the last message still waits`;
      case "failed":
        return t`Failed`;
      case null:
        return t`Not run yet`;
    }
  };
}

export function RunDetails({
  messages,
  newState,
  error,
  log,
  response,
}: {
  messages: TriggerMessage[];
  newState: unknown;
  error: string | null;
  log: TriggerLogEntry[];
  response?: TriggerResponse | null | undefined;
}) {
  const status = response?.status ?? 0;
  return (
    <div className="space-y-3 text-sm">
      {response === null || response === undefined ? null : (
        <section className="space-y-1">
          <h4 className="font-medium">
            <Trans>Response {status}</Trans>
          </h4>
          <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
            {[
              ...response.headers.map(([name, value]) => `${name}: ${value}`),
              "",
              response.body,
            ].join("\n")}
          </pre>
        </section>
      )}
      {error === null ? null : (
        <p className="break-words whitespace-pre-wrap text-destructive">
          {error}
        </p>
      )}
      <section className="space-y-1">
        <h4 className="font-medium">
          <Trans>Messages</Trans>
        </h4>
        {messages.length === 0 ? (
          <p className="text-muted-foreground">
            <Trans>None. Nobody is woken.</Trans>
          </p>
        ) : (
          <ul className="space-y-1">
            {messages.map((message, index) => (
              <li
                key={`${message.to}-${String(index)}`}
                className="rounded-md bg-muted px-2 py-1 break-words whitespace-pre-wrap"
              >
                <span className="font-mono">@{message.to}</span> {message.text}
              </li>
            ))}
          </ul>
        )}
      </section>
      {newState === null || newState === undefined ? null : (
        <section className="space-y-1">
          <h4 className="font-medium">
            <Trans>New state</Trans>
          </h4>
          <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">
            {JSON.stringify(newState, null, 2)}
          </pre>
        </section>
      )}
      {log.length === 0 ? null : (
        <section className="space-y-1">
          <h4 className="font-medium">
            <Trans>Log</Trans>
          </h4>
          <ul className="space-y-0.5 font-mono text-xs">
            {log.map((entry, index) => (
              <li key={String(index)} className="break-all">
                <LogLine entry={entry} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function LogLine({ entry }: { entry: TriggerLogEntry }) {
  switch (entry.type) {
    case "console":
      return <>{entry.text}</>;
    case "fetch": {
      const status = entry.status === undefined ? "" : String(entry.status);
      const ms = entry.durationMs;
      return (
        <>
          {entry.method} {entry.url} {status} <Trans>{ms} ms</Trans>
          {entry.error === undefined ? null : (
            <span className="text-destructive"> {entry.error}</span>
          )}
        </>
      );
    }
    case "dropped": {
      const to = entry.to;
      switch (entry.reason) {
        case "archived":
          return (
            <Trans>Dropped the message to @{to}: the agent is archived.</Trans>
          );
        case "not a target":
          return (
            <Trans>Dropped the message to @{to}: it is not a target.</Trans>
          );
        case "not found":
          return (
            <Trans>
              Dropped the message to @{to}: the agent does not exist.
            </Trans>
          );
      }
    }
  }
}
