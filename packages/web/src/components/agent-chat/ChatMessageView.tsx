import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  BotIcon,
  BrainIcon,
  CheckIcon,
  CopyIcon,
  GlobeIcon,
  WorkflowIcon,
} from "lucide-react";
import { memo, type ReactNode, useEffect, useState } from "react";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "@/components/ui/message";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { QuotedMessage } from "@/definitions/desk.defn";
import { orpc } from "@/lib/orpc";

import { MessageAttachments } from "./Attachments";
import { ChatMarkdown } from "./ChatMarkdown";
import type { AssistantPart, ChatMessage } from "./chatState";
import { QuestionCard } from "./QuestionCard";
import { useQuestions } from "./questionsContext";
import { QuotedDeskMessages, useSenderName } from "./QuotedMessages";
import { SentMessageLine, ToolCallView } from "./ToolCallView";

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
    case "people":
      return <PeopleMessage message={message} agentLabel={agentLabel} />;
    case "question":
      return <QuestionMessage message={message} agentLabel={agentLabel} />;
  }
}

function QuestionMessage({
  message,
  agentLabel,
}: {
  message: Extract<ChatMessage, { role: "question" }>;
  agentLabel: string;
}) {
  const questions = useQuestions();
  const error = message.error ?? "";
  if (message.status === "failed") {
    return (
      <p className="text-sm text-destructive">
        <Trans>Question not asked: {error}</Trans>
      </p>
    );
  }
  const question =
    message.questionId === undefined
      ? undefined
      : questions?.byId.get(message.questionId);
  return (
    <QuestionCard
      agentId={questions?.agentId}
      agentLabel={agentLabel}
      question={question}
      fallbackText={message.question}
    />
  );
}

function PeopleMessage({
  message,
  agentLabel,
}: {
  message: Extract<ChatMessage, { role: "people" }>;
  agentLabel: string;
}) {
  const { t } = useLingui();
  const error = message.error ?? "";
  return (
    <Message
      role="article"
      aria-label={t`Message to people from ${agentLabel}`}
    >
      <MessageContent>
        <MessageHeader className="flex-wrap gap-x-1.5 gap-y-0.5 px-0">
          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">
            <Trans>To people</Trans>
          </span>
          <span className="text-foreground">{agentLabel}</span>
          <span className="font-normal">
            <SentAt sentAt={message.sentAt} />
          </span>
          {message.status === "sending" ? (
            <span className="font-normal">
              <Trans>Posting</Trans>
            </span>
          ) : null}
        </MessageHeader>
        <Bubble
          variant="outline"
          className="max-w-full *:data-[slot=bubble-content]:border-sky-200 *:data-[slot=bubble-content]:bg-sky-50 sm:max-w-[80%] dark:*:data-[slot=bubble-content]:border-sky-800 dark:*:data-[slot=bubble-content]:bg-sky-950/40"
        >
          <BubbleContent>
            <ChatMarkdown text={message.text} />
          </BubbleContent>
        </Bubble>
        <QuotedDeskMessages quotes={message.quotes} />
        {message.status === "failed" ? (
          <p className="text-sm text-destructive">
            <Trans>Not posted: {error}</Trans>
          </p>
        ) : null}
      </MessageContent>
    </Message>
  );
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
    <Message role="article" aria-label={t`Message from ${name}`}>
      <MessageContent>
        <MessageHeader className="flex-wrap gap-x-1.5 gap-y-0.5 px-0 [overflow-wrap:anywhere]">
          <BotIcon aria-hidden className="size-3.5" />
          <span className="text-foreground">
            <Link
              to="/agents/$agentId"
              params={{ agentId: from.agentId }}
              className="hover:underline"
            >
              {name} (@{slug})
            </Link>
            {human === undefined ? null : (
              <>
                {" "}
                <Trans>for {human}</Trans>
              </>
            )}
          </span>
          <span className="font-normal">{note}</span>
        </MessageHeader>
        <Bubble variant="outline">
          <BubbleContent>
            <CollapsedText text={text} />
          </BubbleContent>
        </Bubble>
        <MessageAttachments attachments={attachments} />
        <QuotedDeskMessages quotes={quotes} />
      </MessageContent>
    </Message>
  );
}

const longText =
  "max-h-80 overflow-y-auto break-words whitespace-pre-wrap [overflow-wrap:anywhere]";

function CollapsedText({ text }: { text: string }) {
  const firstLine = text.trim().split("\n", 1)[0] ?? "";
  const multiline = text.trim().includes("\n");
  if (!multiline) {
    return <p className={longText}>{text}</p>;
  }
  return (
    <details className="group/collapsed">
      <summary className="cursor-pointer marker:text-muted-foreground">
        <span className="[overflow-wrap:anywhere] group-open/collapsed:hidden">
          {firstLine}
        </span>
        <span className="hidden text-muted-foreground group-open/collapsed:inline">
          <Trans>Hide message</Trans>
        </span>
      </summary>
      <p className={cn("mt-1", longText)}>{text}</p>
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
  const to = message.toScope ? <Trans>the scope {scopeName}</Trans> : name;
  return (
    <SentMessageLine
      recipient={to}
      recipientLink={
        recipient === undefined ? undefined : (
          <Link
            to="/agents/$agentId"
            params={{ agentId: recipient.id }}
            className="underline"
          >
            <Trans>Open {name}</Trans>
          </Link>
        )
      }
      status={message.status}
      error={message.error}
      text={message.text}
      quoting={message.quotes.join(", ")}
    />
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
    <Message role="article" aria-label={t`Report from subagent ${name}`}>
      <MessageContent>
        <MessageHeader className="flex-wrap gap-x-1.5 gap-y-0.5 px-0 [overflow-wrap:anywhere]">
          <WorkflowIcon aria-hidden className="size-3.5" />
          {message.status === "failed" ? (
            <Trans>Subagent {name} failed</Trans>
          ) : (
            <Trans>Subagent {name} reports</Trans>
          )}
        </MessageHeader>
        <Bubble
          variant={message.status === "failed" ? "destructive" : "outline"}
        >
          <BubbleContent>
            {message.status === "failed" ? (
              <p>
                <Trans>The subagent stopped without an answer.</Trans>
              </p>
            ) : message.text === "" ? null : (
              <ChatMarkdown text={message.text} />
            )}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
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
      answers={message.answers?.question}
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
  note: ReactNode;
  attachments?: readonly AttachmentDto[] | undefined;
}) {
  const { t } = useLingui();
  return (
    <Message role="article" aria-label={t`Message from ${sender}`}>
      <MessageContent>
        <MessageHeader className="flex-wrap gap-x-1.5 gap-y-0.5 px-0 [overflow-wrap:anywhere]">
          <GlobeIcon aria-hidden className="size-3.5" />
          <Trans>External · {sender}</Trans>
          {note === "" ? null : <span className="font-normal">{note}</span>}
        </MessageHeader>
        <Bubble variant="outline">
          <BubbleContent className="border-dashed border-border">
            <p className={longText}>{text}</p>
          </BubbleContent>
        </Bubble>
        <MessageAttachments attachments={attachments} />
      </MessageContent>
    </Message>
  );
}

export function OwnMessage({
  text,
  note,
  attachments,
  answers,
}: {
  text: string;
  note: ReactNode;
  attachments?: readonly AttachmentDto[] | undefined;
  answers?: string | undefined;
}) {
  return (
    <Message align="end">
      <MessageContent>
        {answers === undefined ? null : (
          <p className="max-w-full self-end truncate text-xs text-muted-foreground sm:max-w-[80%]">
            <Trans>Answer to: {answers}</Trans>
          </p>
        )}
        {text === "" ? null : (
          <Bubble variant="muted" align="end">
            <BubbleContent>
              <p className={longText}>{text}</p>
            </BubbleContent>
          </Bubble>
        )}
        <MessageAttachments attachments={attachments} className="items-end" />
        {note === "" ? null : (
          <MessageFooter className="px-0 font-normal">{note}</MessageFooter>
        )}
      </MessageContent>
    </Message>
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
    before.message.status === after.message.status &&
    sameParts(before.message.parts, after.message.parts),
);

function sameParts(
  before: readonly AssistantPart[],
  after: readonly AssistantPart[],
): boolean {
  return (
    before.length === after.length &&
    before.every((part, index) => {
      const other = after[index];
      if (other === undefined || other.type !== part.type) return false;
      if (part.type === "tool" && other.type === "tool") {
        return (
          part.status === other.status &&
          part.output === other.output &&
          part.name === other.name &&
          JSON.stringify(part.input) === JSON.stringify(other.input)
        );
      }
      return "text" in part && "text" in other && part.text === other.text;
    })
  );
}

function AssistantMessageView({
  message,
  agentLabel,
  transcript,
}: {
  message: AssistantChatMessage;
  agentLabel: string;
  transcript: boolean;
}) {
  const writing = message.status === "writing";
  const lastIndex = message.parts.length - 1;
  return (
    <Message role="article" aria-label={agentLabel} aria-busy={writing}>
      <MessageContent>
        {message.parts.length === 0 ? null : (
          <Trace>
            {message.parts.map((part, index) => {
              const key = `${part.type}-${String(index)}`;
              switch (part.type) {
                case "thinking":
                  return (
                    <ReasoningView
                      key={key}
                      text={part.text}
                      thinking={writing && index === lastIndex}
                    />
                  );
                case "text":
                  return (
                    <div key={key} className="py-1 text-foreground">
                      <ChatMarkdown
                        text={part.text}
                        streaming={writing && index === lastIndex}
                      />
                    </div>
                  );
                case "tool":
                  return <ToolCallView key={key} part={part} />;
              }
            })}
          </Trace>
        )}
        {message.status === "done" && message.text !== "" ? (
          <MessageFooter className="px-0">
            <CopyAnswerButton text={message.text} />
          </MessageFooter>
        ) : null}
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
      </MessageContent>
    </Message>
  );
}

function ReasoningView({
  text,
  thinking,
}: {
  text: string;
  thinking: boolean;
}) {
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  return (
    <TraceCollapsible
      open={open ?? thinking}
      onOpenChange={(next) => {
        setOpen(next);
      }}
    >
      <TraceCollapsibleTrigger>
        <TraceLine status={thinking ? "running" : undefined}>
          <TraceIcon>
            <BrainIcon />
          </TraceIcon>
          <TraceTitle>
            {thinking ? <Trans>Thinking</Trans> : <Trans>Thought</Trans>}
          </TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap">
        {text}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function CopyAnswerButton({ text }: { text: string }) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => {
      setCopied(false);
    }, 2000);
    return () => {
      clearTimeout(timeout);
    };
  }, [copied]);
  const label = copied ? t`Copied` : t`Copy answer`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={() => {
              navigator.clipboard
                .writeText(text)
                .then(() => {
                  setCopied(true);
                })
                .catch(() => {});
            }}
          />
        }
      >
        {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
