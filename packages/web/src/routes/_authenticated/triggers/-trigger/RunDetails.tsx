import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import { matchesAgentRef } from "@/definitions/agent.defn";
import type {
  TriggerLogEntry,
  TriggerMessage,
  TriggerResponse,
} from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

const OUTPUT =
  "overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs break-words whitespace-pre-wrap";

export function OutputBlock({
  label,
  tone,
  children,
}: {
  label?: ReactNode;
  tone?: "failed";
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      {label === undefined ? null : (
        <h3 className="text-xs text-muted-foreground">{label}</h3>
      )}
      <pre className={cn(OUTPUT, tone === "failed" && "text-failed")}>
        {children}
      </pre>
    </div>
  );
}

export function RunDetails({
  messages,
  newState,
  error,
  log,
  response,
  isTest = false,
}: {
  messages: TriggerMessage[];
  newState: unknown;
  error: string | null;
  log: TriggerLogEntry[];
  response?: TriggerResponse | null | undefined;
  isTest?: boolean;
}) {
  return (
    <div className="space-y-4 text-sm">
      {error === null ? null : <OutputBlock tone="failed">{error}</OutputBlock>}
      {messages.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs text-muted-foreground">
            {isTest ? (
              <Trans>Messages it would send</Trans>
            ) : (
              <Trans>Messages</Trans>
            )}
          </h3>
          <ul className="space-y-3">
            {messages.map((message, index) => (
              <li key={`${message.to}-${String(index)}`} className="space-y-1">
                <p>
                  <Trans>
                    <span className="text-muted-foreground">To</span>{" "}
                    <Recipient to={message.to} />
                  </Trans>
                </p>
                <pre className={OUTPUT}>{message.text}</pre>
              </li>
            ))}
          </ul>
        </div>
      ) : error === null ? (
        <p>
          {isTest ? (
            <Trans>No messages, so no agent would be woken.</Trans>
          ) : (
            <Trans>No messages, so no agent was woken.</Trans>
          )}
        </p>
      ) : null}
      {response === null || response === undefined ? null : (
        <OutputBlock label={<Trans>Response</Trans>}>
          {[
            String(response.status),
            ...response.headers.map(([name, value]) => `${name}: ${value}`),
            ...(response.body === "" ? [] : ["", response.body]),
          ].join("\n")}
        </OutputBlock>
      )}
      {newState === null || newState === undefined ? null : (
        <OutputBlock label={<Trans>New state</Trans>}>
          {JSON.stringify(newState, null, 2)}
        </OutputBlock>
      )}
      {log.length === 0 ? null : (
        <div className="space-y-1">
          <h3 className="text-xs text-muted-foreground">
            <Trans>Log</Trans>
          </h3>
          <ul className={cn(OUTPUT, "space-y-0.5")}>
            {log.map((entry, index) => (
              <li key={String(index)} className="[overflow-wrap:anywhere]">
                <LogLine entry={entry} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function LogLine({ entry }: { entry: TriggerLogEntry }) {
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
            person. Add them in Settings &gt; People.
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
    case "ci": {
      if (entry.outcome === "not tracked in a test") {
        return <Trans>A test does not track CI status changes.</Trans>;
      }
      const count = entry.objectRefs.length;
      const refs = entry.objectRefs.join(", ");
      return count === 0 ? (
        <Trans>
          Tracked no CI status changes: no agent owns these objects, or the
          integration does not track them.
        </Trans>
      ) : (
        <Trans>Checking CI status of {refs} after 30 quiet seconds.</Trans>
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
      return entry.reason === "archived" ? (
        <Trans>
          Dropped the event on {objectRef}: no agent owns it and the event agent
          is archived.
        </Trans>
      ) : (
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
