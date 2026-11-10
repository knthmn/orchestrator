import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { PaperclipIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
  type SubmitEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  AgentMessage,
  ChatMessageView,
  ExternalMessage,
  OwnMessage,
} from "@/components/agent-chat/ChatMessageView";
import { SubagentsPanel } from "@/components/agent-chat/SubagentsPanel";
import { pageWidth } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ATTACHMENT_MAX_MIB,
  ATTACHMENTS_PER_MESSAGE,
} from "@/definitions/attachment.defn";
import type { DeskQueuedMessage } from "@/definitions/desk.defn";
import { useAttachmentUploads } from "@/hooks/useAttachmentUploads";
import { type PendingMessage, useDeskChat } from "@/hooks/useDeskChat";

import { ComposerAttachments } from "./Attachments";
import { type ChatMessage, type ChatState, chatMessages } from "./chatState";
import { useSenderName } from "./QuotedMessages";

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
  const filePicker = useRef<HTMLInputElement>(null);
  const uploads = useAttachmentUploads();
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
    if (uploads.uploading || uploads.failed) return;
    const attachments = uploads.uploaded();
    if (text === "" && attachments.length === 0) return;
    chat.send(text, attachments);
    setDraft("");
    uploads.clear();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    if (event.clipboardData.getData("text/plain") === "") {
      event.preventDefault();
    }
    uploads.add(files);
  };

  const form = useRef<HTMLFormElement>(null);
  const dragging = useFileDrop(form, !archived, (files) => {
    uploads.add(files);
    composer.current?.focus();
  });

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
            [current.trim(), ...withdrawn.map((item) => item.text)]
              .filter(Boolean)
              .join("\n\n"),
          );
          uploads.restore(withdrawn.flatMap((item) => item.attachments));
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
      <div className={cn(pageWidth, "flex flex-1 flex-col gap-4 py-6")}>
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
        <div className="flex justify-end">
          <SubagentsPanel
            agentId={agentId}
            agentName={agentName}
            changes={chat.state.entries.length}
          />
        </div>
        <ol aria-label={t`Conversation`} className="flex flex-col gap-4">
          {messages.map((message) => (
            <li key={message.key}>
              <ChatMessageView message={message} agentLabel={agentName} />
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
          ref={form}
          onSubmit={submit}
          className={cn(
            "sticky bottom-0 border-t bg-background",
            dragging && "outline-2 -outline-offset-2 outline-ring",
          )}
          aria-label={t`Write a message`}
        >
          <div className={cn(pageWidth, "flex flex-col gap-2 py-3")}>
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
              onPaste={onPaste}
              rows={3}
              className="resize-y"
              aria-describedby="agent-chat-hint"
            />
            <ComposerAttachments
              items={uploads.items}
              onRemove={uploads.remove}
              onRetry={uploads.retry}
            />
            {uploads.problem === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {uploads.problem === "too-many" ? (
                  <Trans>
                    A message can have at most {ATTACHMENTS_PER_MESSAGE} files.
                  </Trans>
                ) : (
                  <Trans>
                    Some files were not added: a file can be at most{" "}
                    {ATTACHMENT_MAX_MIB} MB.
                  </Trans>
                )}
              </p>
            )}
            {uploads.failed ? (
              <p role="alert" className="text-sm text-destructive">
                <Trans>
                  Some files did not upload. Try them again or remove them.
                </Trans>
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="agent-chat-hint" className="text-xs text-muted-foreground">
                <Trans>
                  Enter sends. Shift+Enter adds a new line. Paste or drop files
                  to attach them.
                </Trans>
              </p>
              <div className="flex gap-2">
                <input
                  ref={filePicker}
                  type="file"
                  multiple
                  hidden
                  aria-label={t`Files to attach`}
                  onChange={(event) => {
                    uploads.add([...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => filePicker.current?.click()}
                >
                  <PaperclipIcon aria-hidden />
                  <Trans>Attach files</Trans>
                </Button>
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
                <Button
                  type="submit"
                  disabled={uploads.uploading || uploads.failed}
                >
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

function QueuedMessage({ item }: { item: DeskQueuedMessage }) {
  const { t } = useLingui();
  const senderName = useSenderName();
  const from = item.data?.from;
  const waiting = t`Waiting for the current answer to finish`;
  if (from?.type === "agent") {
    return (
      <AgentMessage
        from={from}
        text={item.text}
        quotes={item.data?.quotes ?? []}
        attachments={item.data?.attachments}
        note={waiting}
      />
    );
  }
  if (from?.type === "external") {
    return (
      <ExternalMessage
        sender={senderName(from)}
        text={item.text}
        note={waiting}
        attachments={item.data?.attachments}
      />
    );
  }
  const sender = from === undefined ? undefined : senderName(from);
  return (
    <OwnMessage
      text={item.text}
      note={sender === undefined ? waiting : `${sender} · ${waiting}`}
      attachments={item.data?.attachments}
    />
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
    return (
      <OwnMessage
        text={message.text}
        note={t`Sending`}
        attachments={message.attachments}
      />
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <OwnMessage
        text={message.text}
        note=""
        attachments={message.attachments}
      />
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

/** Whether files are dragged over `target`; dropped files go to `onFiles`. */
function useFileDrop(
  target: RefObject<HTMLElement | null>,
  active: boolean,
  onFiles: (files: File[]) => void,
): boolean {
  const [dragging, setDragging] = useState(false);
  const handler = useRef(onFiles);
  useLayoutEffect(() => {
    handler.current = onFiles;
  });
  useEffect(() => {
    const element = target.current;
    if (!active || element === null) return;
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files") !== true) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (
        event.relatedTarget instanceof Node &&
        element.contains(event.relatedTarget)
      ) {
        return;
      }
      setDragging(false);
    };
    const drop = (event: DragEvent) => {
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      handler.current(files);
    };
    element.addEventListener("dragover", over);
    element.addEventListener("dragleave", leave);
    element.addEventListener("drop", drop);
    return () => {
      element.removeEventListener("dragover", over);
      element.removeEventListener("dragleave", leave);
      element.removeEventListener("drop", drop);
    };
  }, [target, active]);
  return dragging;
}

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
