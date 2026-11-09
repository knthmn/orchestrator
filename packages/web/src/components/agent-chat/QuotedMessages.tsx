import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { DeskMessageSender, QuotedMessage } from "@/definitions/desk.defn";

export type QuoteView = {
  id: string;
  sender: string;
  sentAt: Date;
  text: string;
  quotedIn: string | undefined;
};

export function QuotedMessages({ quotes }: { quotes: QuoteView[] }) {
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
              <p className="text-xs text-muted-foreground">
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
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function QuotedDeskMessages({ quotes }: { quotes: QuotedMessage[] }) {
  const { t } = useLingui();
  const senderName = (from: DeskMessageSender): string => {
    switch (from.type) {
      case "user":
        return from.name;
      case "trigger": {
        const name = from.name;
        return t`trigger ${name}`;
      }
      case "agent": {
        const agent = `${from.name} (@${from.slug})`;
        const human = from.actingFor?.name;
        return human === undefined ? agent : t`${agent} for ${human}`;
      }
    }
  };
  return (
    <QuotedMessages
      quotes={quotes.map((quote) => ({
        id: quote.id,
        sender: senderName(quote.from),
        sentAt: new Date(quote.sentAt),
        text: quote.text,
        quotedIn: quote.quotedIn,
      }))}
    />
  );
}
