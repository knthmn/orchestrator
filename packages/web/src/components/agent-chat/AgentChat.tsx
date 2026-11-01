import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  type KeyboardEvent,
  type SubmitEvent,
  useEffect,
  memo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { DeskQueuedMessage } from "@/definitions/desk.defn";
import { type PendingMessage, useDeskChat } from "@/hooks/useDeskChat";

import { type ChatMessage, type ChatState, chatMessages } from "./chatState";

export function AgentChat({
  agentId,
  agentName,
  userId,
  archived = false,
}: {
  agentId: string;
  agentName: string;
  /** The signed-in user, whose own withdrawn messages Stop puts back. */
  userId: string;
  archived?: boolean;
}) {
  const { t } = useLingui();
  const chat = useDeskChat(agentId, userId);
  const composer = useRef<HTMLTextAreaElement>(null);
  const messages = chatMessages(chat.state);
  const [draft, setDraft] = useState("");
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const last = messages.at(-1);
  useStickToBottom(
    [
      messages.length,
      last?.text.length,
      chat.pending.length,
      chat.state.queue.length,
    ].join(":"),
  );

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const text = draft.trim();
    if (text === "") return;
    chat.send(text);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submit();
    }
  };

  const stop = () => {
    setStopping(true);
    setStopFailed(false);
    chat
      .stop()
      .then((withdrawn) => {
        if (withdrawn.length > 0) {
          setDraft((current) =>
            [current.trim(), ...withdrawn].filter(Boolean).join("\n\n"),
          );
        }
      })
      .catch(() => {
        setStopFailed(true);
      })
      .finally(() => {
        setStopping(false);
        composer.current?.focus();
      });
  };

  const empty =
    chat.state.loaded &&
    messages.length === 0 &&
    chat.pending.length === 0 &&
    chat.state.queue.length === 0;

  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6">
        {empty ? (
          <p className="text-muted-foreground">
            {archived ? (
              <Trans>No messages.</Trans>
            ) : (
              <Trans>
                No messages yet. Write the first message below. Everyone who
                signs in to this dashboard shares this conversation.
              </Trans>
            )}
          </p>
        ) : null}
        <ol aria-label={t`Conversation`} className="flex flex-col gap-4">
          {messages.map((message) => (
            <li key={message.key}>
              {message.role === "user" ? (
                <UserMessage message={message} />
              ) : (
                <AssistantMessage message={message} agentLabel={agentName} />
              )}
            </li>
          ))}
          {chat.state.queue.map((item) => (
            <li key={`queued-${String(item.submissionId)}`}>
              <QueuedMessage item={item} />
            </li>
          ))}
          {chat.pending.map((message) => (
            <li key={message.requestId}>
              <PendingBubble
                message={message}
                onRetry={() => {
                  chat.retry(message.requestId);
                  composer.current?.focus();
                }}
              />
            </li>
          ))}
        </ol>
        <ChatStatus
          state={chat.state}
          connected={chat.connected}
          lastMessage={messages.at(-1)}
        />
      </div>
      {archived ? (
        <p className="sticky bottom-0 border-t bg-background px-4 py-3 text-center text-sm text-muted-foreground">
          <Trans>This agent is archived. Revive it to send it messages.</Trans>
        </p>
      ) : (
        <form
          onSubmit={submit}
          className="sticky bottom-0 border-t bg-background"
          aria-label={t`Write a message`}
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-3">
            <Label htmlFor="agent-chat-message">
              <Trans>Your message</Trans>
            </Label>
            <Textarea
              id="agent-chat-message"
              ref={composer}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              onKeyDown={onKeyDown}
              rows={3}
              className="resize-y"
              aria-describedby="agent-chat-hint"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="agent-chat-hint" className="text-xs text-muted-foreground">
                <Trans>Enter sends. Shift+Enter adds a new line.</Trans>
              </p>
              <div className="flex gap-2">
                {chat.state.running ? (
                  <Button
                    type="button"
                    variant="outline"
                    isPending={stopping}
                    onClick={stop}
                  >
                    <Trans>Stop answer</Trans>
                  </Button>
                ) : null}
                <Button type="submit">
                  <Trans>Send</Trans>
                </Button>
              </div>
            </div>
            {stopFailed ? (
              <p role="alert" className="text-sm text-destructive">
                <Trans>
                  The answer did not stop. Check your connection and try again.
                </Trans>
              </p>
            ) : null}
          </div>
        </form>
      )}
    </div>
  );
}

function UserMessage({
  message,
}: {
  message: Extract<ChatMessage, { role: "user" }>;
}) {
  const { i18n } = useLingui();
  const sentAt =
    message.sentAt === undefined
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(message.sentAt));
  const note = [message.from?.name, sentAt].filter(Boolean).join(" · ");
  return <OwnMessage text={message.text} note={note} />;
}

function QueuedMessage({ item }: { item: DeskQueuedMessage }) {
  const { t } = useLingui();
  const sender = item.data?.from.name;
  const waiting = t`Waiting for the current answer to finish`;
  return (
    <OwnMessage
      text={item.text}
      note={sender === undefined ? waiting : `${sender} · ${waiting}`}
    />
  );
}

function OwnMessage({ text, note }: { text: string; note: string }) {
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1">
      <p className="rounded-lg bg-muted px-3 py-2 break-words whitespace-pre-wrap">
        {text}
      </p>
      {note === "" ? null : (
        <p className="text-xs text-muted-foreground">{note}</p>
      )}
    </div>
  );
}

function PendingBubble({
  message,
  onRetry,
}: {
  message: PendingMessage;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  if (!message.failed) {
    return <OwnMessage text={message.text} note={t`Sending`} />;
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <OwnMessage text={message.text} note="" />
      {message.archived ? (
        <p role="alert" className="text-xs text-destructive">
          <Trans>Not sent: this agent is archived. Revive it first.</Trans>
        </p>
      ) : (
        <p role="alert" className="text-xs text-destructive">
          <Trans>Not sent. Check your connection and send it again.</Trans>{" "}
          <Button variant="link" size="xs" onClick={onRetry}>
            <Trans>Send again</Trans>
          </Button>
        </p>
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
    before.message.text === after.message.text &&
    before.message.thinking === after.message.thinking &&
    before.message.status === after.message.status,
);

function AssistantMessageView({
  message,
  agentLabel,
}: {
  message: AssistantChatMessage;
  agentLabel: string;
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
          <Trans>The answer failed. Send the message again.</Trans>
        </p>
      ) : null}
    </article>
  );
}

function ChatStatus({
  state,
  connected,
  lastMessage,
}: {
  state: ChatState;
  connected: boolean;
  lastMessage: ChatMessage | undefined;
}) {
  // How the run that just ended answered: its answer is the last message.
  const ended =
    state.runEnded &&
    !state.running &&
    state.failures.length === 0 &&
    lastMessage?.role === "assistant"
      ? lastMessage.status
      : undefined;
  const failure = state.failures.at(-1);
  const retryAttempt = state.retry?.attempt;
  return (
    <>
      <div role="status" className="text-sm text-muted-foreground">
        {!connected ? (
          <Trans>Connection lost. Reconnecting.</Trans>
        ) : !state.loaded ? (
          <Trans>Loading the conversation</Trans>
        ) : state.retry !== undefined ? (
          <Trans>
            The model did not answer. Trying again, attempt {retryAttempt}.
          </Trans>
        ) : state.running ? (
          <Trans>Working on an answer</Trans>
        ) : ended === "done" ? (
          <Trans>Answer finished</Trans>
        ) : ended === "stopped" ? (
          <Trans>Answer stopped</Trans>
        ) : ended === "error" ? (
          <Trans>The answer failed</Trans>
        ) : null}
      </div>
      {failure === undefined ? null : (
        <div role="alert" className="text-sm text-destructive">
          {failure.reason === "no_model" ? (
            <Trans>
              No answer: the medium model tier has no model. Choose one in{" "}
              <Link to="/settings/models" className="underline">
                Model providers
              </Link>
              , then send the message again.
            </Trans>
          ) : (
            <Trans>The message got no answer. Send it again.</Trans>
          )}
        </div>
      )}
    </>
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

/**
 * Keep the page scrolled to the end while new content arrives, unless the
 * user scrolled up. `content` changes when the content grows.
 */
function useStickToBottom(content: string) {
  const atBottom = useRef(true);

  useEffect(() => {
    const onScroll = () => {
      const { scrollY, innerHeight } = window;
      atBottom.current =
        scrollY + innerHeight >= document.documentElement.scrollHeight - 80;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  useLayoutEffect(() => {
    if (atBottom.current) {
      window.scrollTo({ top: document.documentElement.scrollHeight });
    }
  }, [content]);
}
