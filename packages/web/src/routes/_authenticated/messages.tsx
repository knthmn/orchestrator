import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { MessageAttachments } from "@/components/agent-chat/Attachments";
import { QuotedMessages } from "@/components/agent-chat/QuotedMessages";
import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FilterSelect } from "@/components/ui/option-select";
import {
  MESSAGE_LOG_PAGE_SIZE,
  type MessageLogEntryDto,
  type MessageParty,
} from "@/definitions/messageLog.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

const LONG_TEXT = 600;

export const Route = createFileRoute("/_authenticated/messages")({
  component: MessagesPage,
  validateSearch: z.object({ agent: z.uuid().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Messages`) }] }),
});

function MessagesPage() {
  const { t } = useLingui();
  const { agent } = Route.useSearch();
  const navigate = Route.useNavigate();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const log = useInfiniteQuery(
    orpc.messages.list.infiniteOptions({
      input: (before: string | undefined) => ({
        agentId: agent,
        before,
        limit: MESSAGE_LOG_PAGE_SIZE,
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.next ?? undefined,
    }),
  );
  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];

  return (
    <Page>
      <PageHeader
        title={<Trans>Messages</Trans>}
        description={
          <Trans>
            Every message to or from an agent, newest first. Open an agent to
            see its whole conversation.
          </Trans>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="messages-agent">
          <Trans>Agent</Trans>
        </Label>
        <FilterSelect
          id="messages-agent"
          className="w-auto min-w-40"
          value={agent}
          allLabel={t`All agents`}
          options={(agents.data?.agents ?? []).map((item) => ({
            value: item.id,
            label: item.name,
          }))}
          onValueChange={(value) => {
            void navigate({
              search: value === undefined ? {} : { agent: value },
            });
          }}
        />
      </div>
      {log.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The messages could not be loaded. Reload the page.</Trans>
        </p>
      ) : log.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the messages</Trans>
        </p>
      ) : entries.length === 0 ? (
        agent === undefined ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No messages yet. Messages show here once someone writes to an
              agent.
            </Trans>{" "}
            <Link to="/agents/default" className="underline">
              <Trans>Write to the default agent</Trans>
            </Link>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            <Trans>No messages to or from this agent yet.</Trans>{" "}
            <Link
              to="/agents/$agentId"
              params={{ agentId: agent }}
              className="underline"
            >
              <Trans>Open its chat</Trans>
            </Link>{" "}
            <Link to="/messages" className="underline">
              <Trans>Show all agents</Trans>
            </Link>
          </p>
        )
      ) : (
        <ol aria-label={t`Message log`} className="divide-y rounded-md border">
          {entries.map((entry) => (
            <li key={entry.id}>
              <LogEntry entry={entry} />
            </li>
          ))}
        </ol>
      )}
      {log.hasNextPage ? (
        <Button
          variant="outline"
          isPending={log.isFetchingNextPage}
          onClick={() => {
            void log.fetchNextPage();
          }}
        >
          <Trans>Load older messages</Trans>
        </Button>
      ) : null}
    </Page>
  );
}

function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words whitespace-pre-wrap">
        {open ? text : `${text.slice(0, LONG_TEXT)}…`}
      </p>
      <Button
        variant="link"
        size="xs"
        className="px-0"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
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

function LogEntry({ entry }: { entry: MessageLogEntryDto }) {
  const { t, i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(entry.time);
  const partyName = (party: MessageParty): string => {
    const name = party.name;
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
  const fromName = partyName(entry.from);
  const toName = entry.to.type === "people" ? t`People` : entry.to.name;
  const long = entry.text.length > LONG_TEXT;
  return (
    <article className="space-y-1 px-4 py-3">
      <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">
          <Trans>
            {fromName} → {toName}
          </Trans>
        </span>
        <span className="flex items-baseline gap-2 text-xs text-muted-foreground">
          <time dateTime={entry.time.toISOString()}>{time}</time>
          <Link
            to="/agents/$agentId"
            params={{ agentId: entry.agentId }}
            className="underline"
          >
            <Trans>Open the chat</Trans>
          </Link>
        </span>
      </p>
      {long ? (
        <LongText text={entry.text} />
      ) : (
        <p className="text-sm break-words whitespace-pre-wrap">{entry.text}</p>
      )}
      <MessageAttachments attachments={entry.attachments} />
      <QuotedMessages
        quotes={entry.quotes.map((quote) => ({
          id: quote.id,
          sender: partyName(quote.from),
          sentAt: quote.sentAt,
          text: quote.text,
          attachments: quote.attachments,
          quotedIn: quote.quotedIn,
        }))}
      />
    </article>
  );
}
