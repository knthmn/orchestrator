import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { memo, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { QuotedMessage } from "@/definitions/desk.defn";
import { orpc } from "@/lib/orpc";

import { MessageAttachments } from "./Attachments";
import type { ChatMessage } from "./chatState";
import { QuotedDeskMessages, useSenderName } from "./QuotedMessages";

export function ChatMessageView({
  message,
  agentLabel,
  transcript = false,
}: {
  message: ChatMessage;
  agentLabel: string;
  transcript?: boolean;
}) {
  switch (message.role) {
    case "user":
      return <UserMessage message={message} />;
    case "assistant":
      return (
        <AssistantMessage
          message={message}
          agentLabel={agentLabel}
          transcript={transcript}
        />
      );
    case "subagent":
      return <SubagentReport message={message} />;
    case "agent":
      return (
        <AgentMessage
          from={message.from}
          text={message.text}
          quotes={message.quotes}
          attachments={message.attachments}
          note={<SentAt sentAt={message.sentAt} />}
        />
      );
    case "sent":
      return <SentMessage message={message} />;
  }
}

function useSentAt(sentAt: string | undefined): string | undefined {
  const { i18n } = useLingui();
  return sentAt === undefined
    ? undefined
    : new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(sentAt));
}

function SentAt({ sentAt }: { sentAt: string | undefined }) {
  return <>{useSentAt(sentAt)}</>;
}

export function AgentMessage({
  from,
  text,
  quotes,
  attachments,
  note,
}: {
  from: Extract<ChatMessage, { role: "agent" }>["from"];
  text: string;
  quotes: QuotedMessage[];
  attachments?: readonly AttachmentDto[] | undefined;
  note: ReactNode;
}) {
  const { t } = useLingui();
  const name = from.name;
  const slug = from.slug;
  const human = from.actingFor?.name;
  return (
    <article
      aria-label={t`Message from ${name}`}
      className="mr-auto flex max-w-[85%] flex-col gap-1 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground"
    >
      <p>
        <span className="font-medium text-foreground">
          <Trans>
            Message from{" "}
            <Link
              to="/agents/$agentId"
              params={{ agentId: from.agentId }}
              className="underline"
            >
              {name} (@{slug})
            </Link>
          </Trans>
          {human === undefined ? null : (
            <>
              {" "}
              <Trans>for {human}</Trans>
            </>
          )}
        </span>{" "}
        <span className="text-xs">{note}</span>
      </p>
      <CollapsedText text={text} className="text-foreground" />
      <MessageAttachments attachments={attachments} />
      <QuotedDeskMessages quotes={quotes} />
    </article>
  );
}

function CollapsedText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const firstLine = text.trim().split("\n", 1)[0] ?? "";
  return (
    <details className="group">
      <summary className="cursor-pointer">
        <span className="group-open:hidden">
          {firstLine === "" ? <Trans>Show message</Trans> : firstLine}
        </span>
        <span className="hidden group-open:inline">
          <Trans>Hide message</Trans>
        </span>
      </summary>
      <p className={cn("mt-1 break-words whitespace-pre-wrap", className)}>
        {text}
      </p>
    </details>
  );
}

function SentMessage({
  message,
}: {
  message: Extract<ChatMessage, { role: "sent" }>;
}) {
  const agents = useQuery({
    ...orpc.agents.list.queryOptions(),
    enabled: !message.toScope,
  });
  const scopes = useQuery({
    ...orpc.scopes.list.queryOptions(),
    enabled: message.toScope,
  });
  const recipient = message.toScope
    ? undefined
    : agents.data?.agents.find((agent) => agent.slug === message.to);
  const scopeName =
    scopes.data?.scopes.find((scope) => scope.slug === message.to)?.name ??
    `@${message.to}`;
  const name = recipient?.name ?? `@${message.to}`;
  const error = message.error;
  const quoting = message.quotes.join(", ");
  const to = message.toScope ? (
    <Trans>the scope {scopeName}</Trans>
  ) : recipient === undefined ? (
    name
  ) : (
    <Link
      to="/agents/$agentId"
      params={{ agentId: recipient.id }}
      className="underline"
    >
      {name}
    </Link>
  );
  return (
    <div className="flex flex-col gap-1 text-sm text-muted-foreground">
      <p>
        <Trans>To {to}</Trans>
        {message.status === "sending" ? (
          <span className="ml-2">
            <Trans>Sending</Trans>
          </span>
        ) : null}
        {message.status === "failed" ? (
          <span className="ml-2 text-destructive">
            {error === undefined || error === "" ? (
              <Trans>Not sent</Trans>
            ) : (
              <Trans>Not sent: {error}</Trans>
            )}
          </span>
        ) : null}
      </p>
      <CollapsedText text={message.text} />
      {message.quotes.length === 0 ? null : (
        <p className="text-xs">
          <Trans>Quoting {quoting}</Trans>
        </p>
      )}
    </div>
  );
}

function SubagentReport({
  message,
}: {
  message: Extract<ChatMessage, { role: "subagent" }>;
}) {
  const { t } = useLingui();
  const name = message.name;
  return (
    <article
      aria-label={t`Report from subagent ${name}`}
      className="flex max-w-[85%] flex-col gap-1 rounded-lg border border-dashed px-3 py-2"
    >
      <p className="text-xs font-medium text-muted-foreground">
        {message.status === "failed" ? (
          <Trans>Subagent {name} failed</Trans>
        ) : (
          <Trans>Subagent {name} reports</Trans>
        )}
      </p>
      {message.status === "failed" ? (
        <p className="text-sm">
          <Trans>The subagent stopped without an answer.</Trans>
        </p>
      ) : message.text === "" ? null : (
        <div className={markdownClassName}>
          <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {message.text}
          </Markdown>
        </div>
      )}
    </article>
  );
}

function UserMessage({
  message,
}: {
  message: Extract<ChatMessage, { role: "user" }>;
}) {
  const sentAt = useSentAt(message.sentAt);
  const senderName = useSenderName();
  if (message.from?.type === "external") {
    return (
      <ExternalMessage
        sender={senderName(message.from)}
        text={message.text}
        note={sentAt ?? ""}
        attachments={message.attachments}
      />
    );
  }
  const note = [
    message.from === undefined ? undefined : senderName(message.from),
    sentAt,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <OwnMessage
      text={message.text}
      note={note}
      attachments={message.attachments}
    />
  );
}

export function ExternalMessage({
  sender,
  text,
  note,
  attachments,
}: {
  sender: string;
  text: string;
  note: string;
  attachments?: readonly AttachmentDto[] | undefined;
}) {
  const { t } = useLingui();
  return (
    <article
      aria-label={t`Message from ${sender}`}
      className="mr-auto flex max-w-[85%] flex-col gap-1"
    >
      <p className="text-xs text-muted-foreground">
        <Trans>External · {sender}</Trans>
      </p>
      <p className="rounded-lg border border-dashed px-3 py-2 break-words whitespace-pre-wrap">
        {text}
      </p>
      <MessageAttachments attachments={attachments} />
      {note === "" ? null : (
        <p className="text-xs text-muted-foreground">{note}</p>
      )}
    </article>
  );
}

export function OwnMessage({
  text,
  note,
  attachments,
}: {
  text: string;
  note: string;
  attachments?: readonly AttachmentDto[] | undefined;
}) {
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1">
      {text === "" ? null : (
        <p className="rounded-lg bg-muted px-3 py-2 break-words whitespace-pre-wrap">
          {text}
        </p>
      )}
      <MessageAttachments attachments={attachments} className="items-end" />
      {note === "" ? null : (
        <p className="text-xs text-muted-foreground">{note}</p>
      )}
    </div>
  );
}

type AssistantChatMessage = Extract<ChatMessage, { role: "assistant" }>;

/** Rendered again only when its own content changes, so streaming re-parses only the live answer. */
const AssistantMessage = memo(
  AssistantMessageView,
  (before, after) =>
    before.agentLabel === after.agentLabel &&
    before.transcript === after.transcript &&
    before.message.text === after.message.text &&
    before.message.thinking === after.message.thinking &&
    before.message.status === after.message.status,
);

function AssistantMessageView({
  message,
  agentLabel,
  transcript,
}: {
  message: AssistantChatMessage;
  agentLabel: string;
  transcript: boolean;
}) {
  return (
    <article
      aria-label={agentLabel}
      aria-busy={message.status === "writing"}
      className="flex flex-col gap-2"
    >
      {message.thinking === "" ? null : (
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">
            <Trans>Thinking</Trans>
          </summary>
          <p className="mt-1 break-words whitespace-pre-wrap">
            {message.thinking}
          </p>
        </details>
      )}
      {message.text === "" ? null : (
        <div className={markdownClassName}>
          <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {message.text}
          </Markdown>
        </div>
      )}
      {message.status === "stopped" ? (
        <p className="text-xs text-muted-foreground">
          <Trans>Stopped</Trans>
        </p>
      ) : null}
      {message.status === "interrupted" ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Interrupted by a server restart. The answer starts again below.
          </Trans>
        </p>
      ) : null}
      {message.status === "error" ? (
        <p className="text-sm text-destructive">
          {transcript ? (
            <Trans>The answer failed.</Trans>
          ) : (
            <Trans>The answer failed. Send the message again.</Trans>
          )}
        </p>
      ) : null}
    </article>
  );
}

/**
 * Answer headings sit below the page heading, and images show as links, so
 * an answer cannot make every viewer load a remote image.
 */
const markdownComponents: Components = {
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h5>{children}</h5>,
  h4: ({ children }) => <h6>{children}</h6>,
  img: ({ src, alt }) =>
    typeof src === "string" ? (
      <a href={src} rel="noreferrer noopener" target="_blank">
        {alt === undefined || alt === "" ? src : alt}
      </a>
    ) : null,
};

const markdownClassName = cn(
  "max-w-none break-words",
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h4]:mt-3 [&_h4]:mb-1 [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold",
  "[&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-sm",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_table]:my-2 [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1",
);
