import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { MessageAttachments } from "@/components/agent-chat/Attachments";
import { QuotedMessages } from "@/components/agent-chat/QuotedMessages";
import { AgentAvatarById } from "@/components/agent/AgentAvatar";
import { AgentName, type useAgentLabels } from "@/components/agent/AgentName";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  MessageLogEntryDto,
  MessageParty,
} from "@/definitions/messageLog.defn";

const LONG_TEXT = 160;

function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1 text-sm">
      <p
        className={
          open
            ? "break-words whitespace-pre-wrap"
            : "line-clamp-4 break-words whitespace-pre-wrap"
        }
      >
        {open ? text : `${text.slice(0, LONG_TEXT)}…`}
      </p>
      <Button
        variant="link"
        size="xs"
        className="px-0"
        aria-expanded={open}
        onClick={() => {
          setOpen((previous) => !previous);
        }}
      >
        {open ? (
          <Trans>Show less</Trans>
        ) : (
          <Trans>Show the whole message</Trans>
        )}
      </Button>
    </div>
  );
}

export function LogEntry({
  entry,
  labels,
}: {
  entry: MessageLogEntryDto;
  labels: ReturnType<typeof useAgentLabels>;
}) {
  const { t } = useLingui();
  const partyName = (party: MessageParty): string => {
    const name = party.type === "agent" ? labels.label(party.id) : party.name;
    const human = party.actingFor;
    const kind = party.integration ?? "";
    if (party.type === "external") {
      const id = party.id;
      if (party.known === true) return t`${name} via ${kind}`;
      return name === id
        ? t`external user ${name} via ${kind}`
        : t`external user ${name} (${id}) via ${kind}`;
    }
    return human === undefined ? name : t`${name} for ${human}`;
  };
  const partyLabel = (party: MessageParty, link = false) => {
    const name = partyName(party);
    const item = party.type === "agent" ? labels.identity(party.id) : undefined;
    if (!item)
      return <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>;
    const agent = <AgentName {...item} wrap />;
    const human = party.actingFor;
    const content =
      human === undefined ? (
        agent
      ) : (
        <Trans>
          {agent} for {human}
        </Trans>
      );
    return link ? (
      <Link
        to="/agents/$agentId"
        params={{ agentId: party.id }}
        className="min-w-0 [overflow-wrap:anywhere] hover:underline"
        title={name}
        aria-label={name}
      >
        {content}
      </Link>
    ) : (
      content
    );
  };
  const long =
    entry.text.length > LONG_TEXT || entry.text.split("\n").length > 4;
  return (
    <article className="group space-y-2 py-4">
      <div className="flex items-start justify-between gap-3 text-sm">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {entry.from.type === "agent" ? (
            <AgentAvatarById
              agentId={entry.from.id}
              size={24}
              className="mt-0.5 shrink-0"
            />
          ) : null}
          <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1">
            <dt className="text-xs text-muted-foreground">
              <Trans>From</Trans>
            </dt>
            <dd className="min-w-0 font-medium">
              {partyLabel(entry.from, true)}
            </dd>
            <dt className="text-xs text-muted-foreground">
              <Trans>To</Trans>
            </dt>
            <dd className="min-w-0">{partyLabel(entry.to, true)}</dd>
          </dl>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <RelativeTime date={entry.time} />
          <Link
            to="/agents/$agentId"
            params={{ agentId: entry.agentId }}
            aria-label={t`View desk`}
            title={t`View desk`}
            className="inline-flex size-6 items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:size-11"
          >
            <ArrowUpRightIcon aria-hidden className="size-4" />
          </Link>
        </span>
      </div>
      {long ? (
        <LongText text={entry.text} />
      ) : (
        <p className="text-sm break-words whitespace-pre-wrap">{entry.text}</p>
      )}
      <MessageAttachments attachments={entry.attachments} />
      <QuotedMessages
        quotes={entry.quotes.map((quote) => ({
          id: quote.id,
          sender: partyLabel(quote.from),
          sentAt: quote.sentAt,
          text: quote.text,
          attachments: quote.attachments,
          quotedIn: quote.quotedIn,
        }))}
      />
    </article>
  );
}
