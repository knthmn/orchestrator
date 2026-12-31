import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { AgentName } from "@/components/agent/AgentName";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { DeskMessageSender, QuotedMessage } from "@/definitions/desk.defn";

import { useAgentNames } from "./agentNamesContext";
import { MessageAttachments } from "./Attachments";
import { integrationName } from "./integrationName";

export function IntegrationContext({ text }: { text: string }) {
  return (
    <details className="max-w-full self-end text-xs text-muted-foreground">
      <summary className="cursor-pointer py-1 sm:py-1.5 pointer-coarse:py-3.5">
        <Trans>Integration context</Trans>
      </summary>
      <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{text}</p>
    </details>
  );
}

type QuoteView = {
  id: string;
  sender: ReactNode;
  sentAt: Date;
  text: string;
  context: string | undefined;
  attachments?: readonly AttachmentDto[] | undefined;
  quotedIn: string | undefined;
};

function QuotedMessages({ quotes }: { quotes: QuoteView[] }) {
  const { t, i18n } = useLingui();
  if (quotes.length === 0) return null;
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const count = quotes.length;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {t`${plural(count, {
          one: "Quotes # message",
          other: "Quotes # messages",
        })}`}
      </summary>
      <ul className="mt-1 space-y-2">
        {quotes.map((quote) => {
          const { id, sender, quotedIn } = quote;
          return (
            <li key={id} className="border-l-2 pl-3">
              <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                {quotedIn === undefined ? (
                  <Trans>
                    {id} from {sender}
                  </Trans>
                ) : (
                  <Trans>
                    {id} from {sender}, quoted in {quotedIn}
                  </Trans>
                )}{" "}
                ·{" "}
                <time dateTime={quote.sentAt.toISOString()}>
                  {format.format(quote.sentAt)}
                </time>
              </p>
              <p className="break-words whitespace-pre-wrap text-foreground">
                {quote.text}
              </p>
              {quote.context ? (
                <IntegrationContext text={quote.context} />
              ) : null}
              <MessageAttachments
                attachments={quote.attachments}
                className="mt-1"
              />
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function useSenderName(): (from: DeskMessageSender) => string {
  const { t } = useLingui();
  const names = useAgentNames();
  return (from) => {
    switch (from.type) {
      case "user":
        return from.name;
      case "trigger": {
        const name = from.name;
        return t`trigger ${name}`;
      }
      case "reminder":
        return t`reminder`;
      case "agent": {
        const agent = names?.label(from.agentId) ?? from.name;
        const human = from.actingFor?.name;
        return human === undefined ? agent : t`${agent} for ${human}`;
      }
      case "status": {
        const kind = from.kind;
        return t`CI status via ${kind}`;
      }
      case "external": {
        const kind = integrationName(from.kind);
        if (from.human !== undefined) {
          const person = from.human.name;
          return t`${person} via ${kind}`;
        }
        const id = from.externalUser.id;
        const person =
          from.externalUser.displayName ?? from.externalUser.handle ?? id;
        return person === id
          ? t`external user ${person} via ${kind}`
          : t`external user ${person} (${id}) via ${kind}`;
      }
    }
  };
}

export function QuotedDeskMessages({ quotes }: { quotes: QuotedMessage[] }) {
  const senderName = useSenderName();
  const names = useAgentNames();
  const sender = (from: DeskMessageSender) => {
    if (from.type !== "agent") return senderName(from);
    const identity = names?.identity(from.agentId);
    if (!identity) return senderName(from);
    const human = from.actingFor?.name;
    const agent = <AgentName {...identity} wrap />;
    return human === undefined ? (
      agent
    ) : (
      <Trans>
        {agent} for {human}
      </Trans>
    );
  };
  return (
    <QuotedMessages
      quotes={quotes.map((quote) => ({
        id: quote.id,
        sender: sender(quote.from),
        sentAt: new Date(quote.sentAt),
        text: quote.text,
        context:
          quote.from.type === "external"
            ? quote.from.linked?.context
            : undefined,
        attachments: quote.attachments,
        quotedIn: quote.quotedIn,
      }))}
    />
  );
}
