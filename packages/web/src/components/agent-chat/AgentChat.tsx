import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowUpIcon,
  Clock3Icon,
  CornerDownRightIcon,
  ListEndIcon,
  PaperclipIcon,
  SquareIcon,
} from "lucide-react";
import {
  type ClipboardEvent,
  type FocusEvent,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  AgentMessage,
  ChatMessageView,
  ExternalMessage,
  OwnMessage,
} from "@/components/agent-chat/ChatMessageView";
import { pageWidth } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ATTACHMENT_MAX_MIB,
  ATTACHMENTS_PER_MESSAGE,
} from "@/definitions/attachment.defn";
import type { DeskDelivery, DeskQueuedMessage } from "@/definitions/desk.defn";
import {
  type AttachmentUploads,
  useAttachmentUploads,
} from "@/hooks/useAttachmentUploads";
import {
  type AnswerConflict,
  type PendingMessage,
  useDeskChat,
} from "@/hooks/useDeskChat";
import { orpc } from "@/lib/orpc";

import { ComposerAttachments } from "./Attachments";
import { ChatScroller, type ChatScrollerRow } from "./ChatScroller";
import { chatMessages } from "./chatState";
import { ChatStatus } from "./ChatStatus";
import { QuestionsContext } from "./questionsContext";
import { useSenderName } from "./QuotedMessages";

const QUESTIONS_REFRESH_MS = 5_000;

export function AgentChat({
  agentId,
  agentName,
  userId,
  archived = false,
  reviveAction,
  onPeopleMessage,
  question,
}: {
  agentId: string;
  agentName: string;
  /** The signed-in user, whose own withdrawn messages Stop puts back. */
  userId: string;
  archived?: boolean;
  reviveAction?: ReactNode;
  onPeopleMessage?: () => void;
  question?: string | undefined;
}) {
  const { t } = useLingui();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const uploads = useAttachmentUploads();
  const restoreUploads = uploads.restore;
  const onAnswerConflict = useCallback(
    (closed: AnswerConflict) => {
      setDraft((current) =>
        [current.trim(), closed.text].filter(Boolean).join("\n\n"),
      );
      restoreUploads(closed.attachments);
      composer.current?.focus();
    },
    [restoreUploads],
  );
  const chat = useDeskChat(agentId, userId, onAnswerConflict);
  const messages = chatMessages(chat.state);
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const queryClient = useQueryClient();
  const entryCount = chat.state.entries.length;
  const peopleCount = messages.filter(
    (message) => message.role === "people" && message.status === "sent",
  ).length;
  const seenPeopleCount = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!chat.state.loaded) return;
    if (
      seenPeopleCount.current !== undefined &&
      peopleCount > seenPeopleCount.current
    ) {
      onPeopleMessage?.();
    }
    seenPeopleCount.current = peopleCount;
  }, [peopleCount, chat.state.loaded, onPeopleMessage]);
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: orpc.desks.subagents.queryKey({ input: { agentId } }),
    });
  }, [entryCount, agentId, queryClient]);

  const questions = useQuery({
    ...orpc.desks.questions.queryOptions({ input: { agentId } }),
    refetchInterval: QUESTIONS_REFRESH_MS,
  });
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: orpc.desks.questions.queryKey({ input: { agentId } }),
    });
  }, [entryCount, agentId, queryClient]);
  const questionData = questions.data;
  const questionList = questionData?.questions ?? [];
  const questionsView = useMemo(
    () => ({
      agentId,
      byId: new Map(
        (questionData?.questions ?? []).map((question) => [
          question.id,
          question,
        ]),
      ),
    }),
    [agentId, questionData],
  );
  const openQuestion = questionList.findLast(
    (question) => question.state === "open" && question.freeText,
  );

  const conflict = chat.conflict;
  const conflictBy = conflict?.answeredBy ?? "";

  const send = (delivery: DeskDelivery) => {
    const text = draft.trim();
    if (uploads.uploading || uploads.failed) return;
    const attachments = uploads.uploaded();
    if (text === "" && attachments.length === 0) return;
    chat.send(
      text,
      attachments,
      delivery,
      openQuestion === undefined
        ? undefined
        : { id: openQuestion.id, question: openQuestion.question },
    );
    setDraft("");
    uploads.clear();
  };

  const submit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    send("steer");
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
      !event.nativeEvent.isComposing &&
      !prefersTouch()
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

  const hashIndex =
    question !== undefined && /^q\d+$/.test(question)
      ? messages.findIndex(
          (message) =>
            message.role === "question" && message.questionId === question,
        )
      : -1;
  const hashRow = hashIndex < 0 ? undefined : `message-${String(hashIndex)}`;

  const rows: ChatScrollerRow[] = [
    // Keyed by position, so the live answer keeps its row when it is saved.
    ...messages.map((message, index) => ({
      key: `message-${String(index)}`,
      content: <ChatMessageView message={message} agentLabel={agentName} />,
    })),
    ...chat.state.queue.map((item) => ({
      key: `queued-${String(item.submissionId)}`,
      content: <QueuedMessage item={item} />,
    })),
    ...chat.pending.map((message) => ({
      key: message.requestId,
      content: (
        <PendingBubble
          message={message}
          onRetry={() => {
            chat.retry(message.requestId);
            composer.current?.focus();
          }}
        />
      ),
    })),
  ];

  return (
    <QuestionsContext.Provider value={questionsView}>
      <div className="flex min-h-0 flex-1 flex-col">
        <ChatScroller
          label={t`Conversation`}
          rows={rows}
          scrollTo={hashRow}
          empty={
            empty ? (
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
            ) : undefined
          }
        />
        <div className={pageWidth}>
          <ChatStatus
            state={chat.state}
            connected={chat.connected}
            lastMessage={messages.at(-1)}
          />
        </div>
        {archived ? (
          <div
            className={cn(
              pageWidth,
              "flex flex-wrap items-center justify-center gap-x-3 gap-y-2 pt-2 pb-4 text-center text-sm text-muted-foreground",
            )}
          >
            <p>
              <Trans>
                This agent is archived. Revive it to send it messages.
              </Trans>
            </p>
            {reviveAction}
          </div>
        ) : (
          <ChatComposer
            formRef={form}
            composerRef={composer}
            agentName={agentName}
            draft={draft}
            onDraftChange={(next) => {
              setDraft(next);
              chat.clearConflict();
            }}
            onSubmit={submit}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            uploads={uploads}
            dragging={dragging}
            running={chat.state.running}
            sending={chat.pending.some(
              (message) => !message.failed && message.delivery === "steer",
            )}
            queueing={chat.pending.some(
              (message) => !message.failed && message.delivery === "followUp",
            )}
            stopping={stopping}
            stopFailed={stopFailed}
            onStop={stop}
            onQueue={() => {
              send("followUp");
              composer.current?.focus();
            }}
            answering={openQuestion?.question}
            conflict={
              conflict === undefined
                ? undefined
                : conflict.state === "withdrawn"
                  ? t`The agent withdrew that question. Your text is back in the box.`
                  : conflict.answeredBy === null
                    ? t`Someone answered that question first. Your text is back in the box.`
                    : t`${conflictBy} answered that question first. Your text is back in the box.`
            }
          />
        )}
      </div>
    </QuestionsContext.Provider>
  );
}

function ChatComposer({
  formRef,
  composerRef,
  agentName,
  draft,
  onDraftChange,
  onSubmit,
  onKeyDown,
  onPaste,
  uploads,
  dragging,
  running,
  sending,
  queueing,
  stopping,
  stopFailed,
  onStop,
  onQueue,
  answering,
  conflict,
}: {
  formRef?: RefObject<HTMLFormElement | null>;
  composerRef?: RefObject<HTMLTextAreaElement | null>;
  agentName: string;
  draft: string;
  onDraftChange: (draft: string) => void;
  onSubmit: (event?: SubmitEvent<HTMLFormElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  uploads: AttachmentUploads;
  dragging: boolean;
  running: boolean;
  sending: boolean;
  queueing: boolean;
  stopping: boolean;
  stopFailed: boolean;
  onStop: () => void;
  onQueue: () => void;
  answering?: string | undefined;
  conflict?: string | undefined;
}) {
  const { t } = useLingui();
  const filePicker = useRef<HTMLInputElement>(null);
  const answeringLine = answering?.split("\n", 1)[0] ?? "";
  const answeringNoteId = useId();
  const focusedAction = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const action = focusedAction.current;
    if (running || action === null) return;
    focusedAction.current = null;
    const lost =
      document.activeElement === null ||
      document.activeElement === document.body;
    if (!action.isConnected && lost) composerRef?.current?.focus();
  }, [running, composerRef]);
  const trackFocus = {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      focusedAction.current = event.currentTarget;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.isConnected) focusedAction.current = null;
    },
  };
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="shrink-0"
      aria-label={t`Write a message`}
    >
      <div className={cn(pageWidth, "flex flex-col gap-2 pt-2 pb-4")}>
        {conflict === undefined ? null : (
          <p role="status" className="text-xs text-destructive">
            {conflict}
          </p>
        )}
        {answering === undefined ? null : (
          <p
            id={answeringNoteId}
            className="truncate rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          >
            <Trans>Your message answers: {answeringLine}</Trans>
          </p>
        )}
        <InputGroup
          className={cn(
            "rounded-2xl bg-background shadow-lg",
            dragging && "outline-2 outline-offset-2 outline-ring",
          )}
        >
          <Label htmlFor="agent-chat-message" className="sr-only">
            <Trans>Your message</Trans>
          </Label>
          {uploads.items.length === 0 ? null : (
            <InputGroupAddon align="block-start">
              <ComposerAttachments
                items={uploads.items}
                onRemove={uploads.remove}
                onRetry={uploads.retry}
              />
            </InputGroupAddon>
          )}
          <InputGroupTextarea
            id="agent-chat-message"
            ref={composerRef}
            value={draft}
            onChange={(event) => {
              onDraftChange(event.target.value);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={2}
            placeholder={
              running
                ? t`Message ${agentName}. It reads it after its current step.`
                : t`Message ${agentName}`
            }
            enterKeyHint="enter"
            className="max-h-64 min-h-14 px-4 pt-3"
            aria-describedby={
              answering === undefined
                ? "agent-chat-hint"
                : `${answeringNoteId} agent-chat-hint`
            }
          />
          <InputGroupAddon align="block-end" className="gap-1">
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
            <ComposerButton
              label={t`Attach files`}
              onClick={() => filePicker.current?.click()}
            >
              <PaperclipIcon aria-hidden />
            </ComposerButton>
            <p id="agent-chat-hint" className="sr-only">
              {running ? (
                <Trans>
                  Send delivers it after {agentName}&apos;s current step. Queue
                  for after this answer sends it when the answer ends.
                </Trans>
              ) : null}{" "}
              <Trans>
                Enter sends, Shift+Enter adds a new line. On touch screens,
                Enter adds a new line. Paste or drop files to attach them.
              </Trans>
            </p>
            <span className="me-auto" />
            {running ? (
              <ComposerButton
                label={t`Stop answer`}
                {...trackFocus}
                variant="destructive"
                isPending={stopping}
                onClick={onStop}
              >
                {stopping ? null : (
                  <SquareIcon aria-hidden className="size-3 fill-current" />
                )}
              </ComposerButton>
            ) : null}
            {running ? (
              <ComposerButton
                label={t`Queue for after this answer`}
                {...trackFocus}
                isPending={queueing || uploads.uploading}
                disabled={uploads.failed}
                onClick={onQueue}
              >
                {queueing || uploads.uploading ? null : (
                  <ListEndIcon aria-hidden />
                )}
              </ComposerButton>
            ) : null}
            <ComposerButton
              label={
                running ? t`Send now, read after the current step` : t`Send`
              }
              type="submit"
              variant="default"
              isPending={sending || uploads.uploading}
              disabled={uploads.uploading || uploads.failed}
            >
              {sending || uploads.uploading ? null : (
                <ArrowUpIcon aria-hidden />
              )}
            </ComposerButton>
          </InputGroupAddon>
        </InputGroup>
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
        {stopFailed ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>
              The answer did not stop. Check your connection and try again.
            </Trans>
          </p>
        ) : null}
      </div>
    </form>
  );
}

function prefersTouch(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

function ComposerButton({
  label,
  children,
  variant = "ghost",
  ...props
}: Omit<ComponentProps<typeof InputGroupButton>, "size" | "aria-label"> & {
  label: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <InputGroupButton
            size="icon-sm"
            variant={variant}
            className="rounded-full"
            aria-label={label}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function QueuedNote({ delivery }: { delivery: DeskDelivery }) {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-foreground">
      {delivery === "steer" ? (
        <>
          <CornerDownRightIcon aria-hidden className="size-3" />
          <Trans>Sent after the current step</Trans>
        </>
      ) : (
        <>
          <Clock3Icon aria-hidden className="size-3" />
          <Trans>Queued as a follow-up</Trans>
        </>
      )}
    </span>
  );
}

function QueuedMessage({ item }: { item: DeskQueuedMessage }) {
  const senderName = useSenderName();
  const from = item.data?.from;
  const waiting = <QueuedNote delivery={item.delivery} />;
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
      note={
        sender === undefined ? (
          waiting
        ) : (
          <>
            {sender} · {waiting}
          </>
        )
      }
      attachments={item.data?.attachments}
      answers={item.data?.answers?.question}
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
        answers={message.answersQuestion}
      />
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <OwnMessage
        text={message.text}
        note=""
        attachments={message.attachments}
        answers={message.answersQuestion}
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
