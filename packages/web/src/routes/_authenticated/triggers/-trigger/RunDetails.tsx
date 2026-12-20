import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { AgentNameById } from "@/components/agent/AgentName";
import { matchesAgentRef } from "@/definitions/agent.defn";
import type {
  TriggerLogEntry,
  TriggerMessage,
  TriggerResponse,
} from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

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
                className="border-b py-2 break-words whitespace-pre-wrap"
              >
                <span className="font-medium">
                  <Recipient to={message.to} />
                </span>{" "}
                {message.text}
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
    case "secret left out": {
      const key = entry.key;
      return <Trans>{key} left out: no longer granted</Trans>;
    }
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
    case "unknown sender": {
      const user = entry.externalUserId;
      const objectRef = entry.objectRef;
      const error = entry.error ?? "";
      return (
        <>
          <Trans>
            Dropped the event on {objectRef}: external user {user} maps to no
            person. Add them under People in Settings &gt; Integrations.
          </Trans>{" "}
          {entry.lookup === "no email" ? (
            <Trans>The service shows no email for them.</Trans>
          ) : entry.lookup === "no match" ? (
            <Trans>Their email matches no person.</Trans>
          ) : entry.lookup === "failed" ? (
            <span className="text-destructive">
              <Trans>The email lookup failed: {error}</Trans>
            </span>
          ) : null}
        </>
      );
    }
    case "linked by email": {
      const user = entry.externalUserId;
      const name = entry.name;
      return (
        <Trans>
          Linked external user {user} to {name} by email.
        </Trans>
      );
    }
    case "email lookup failed": {
      const user = entry.externalUserId;
      const error = entry.error;
      return (
        <span className="text-destructive">
          <Trans>
            The email lookup for external user {user} failed: {error}
          </Trans>
        </span>
      );
    }
    case "signing secret": {
      if (entry.outcome === "not recorded in a test") {
        return (
          <Trans>
            A test does not record the signing secret sent by the service.
          </Trans>
        );
      }
      return entry.outcome === "recorded" ? (
        <Trans>
          Recorded the webhook verification secret on the connection.
        </Trans>
      ) : (
        <Trans>
          Ignored a new webhook verification secret because the connection
          already has one.
        </Trans>
      );
    }
    case "no integration": {
      const key = entry.routingKey;
      return entry.reason === "not minted" ? (
        <Trans>
          Dropped the event from installation {key}: this integration has no app
          credential, so it cannot route app events. Give it the app credential.
        </Trans>
      ) : (
        <Trans>
          Dropped the event: no integration of the same app has installation{" "}
          {key} in this scope. Add an integration whose credential uses that
          installation.
        </Trans>
      );
    }
    case "not owned": {
      const objectRef = entry.objectRef;
      return (
        <Trans>
          Dropped the event on {objectRef}: no agent owns it, and the event
          wakes only an owner.
        </Trans>
      );
    }
    case "no receiver": {
      const objectRef = entry.objectRef;
      return (
        <Trans>
          Dropped the event on {objectRef}: no agent owns it and the integration
          has no event agent.
        </Trans>
      );
    }
    case "dropped": {
      const to = <Recipient to={entry.to} />;
      switch (entry.reason) {
        case "archived":
          return (
            <Trans>Dropped the message to {to}: the agent is archived.</Trans>
          );
        case "not a target":
          return (
            <Trans>Dropped the message to {to}: it is not a target.</Trans>
          );
        case "not found":
          return (
            <Trans>
              Dropped the message to {to}: the agent does not exist.
            </Trans>
          );
      }
    }
  }
}

function Recipient({ to }: { to: string }) {
  const agents = useQuery(orpc.agents.list.queryOptions());
  const agent = agents.data?.agents.find((item) => matchesAgentRef(item, to));
  return agent === undefined ? (
    <>{to}</>
  ) : (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="hover:underline"
    >
      <AgentNameById agentId={agent.id} />
    </Link>
  );
}
