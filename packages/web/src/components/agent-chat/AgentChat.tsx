import { Trans, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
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
  type Ref,
  type RefObject,
  type SubmitEvent,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  AgentMessage,
  ExternalMessage,
  OwnMessage,
} from "@/components/agent-chat/ChatMessageView";
import { EmptyState, InlineError } from "@/components/page/ListStates";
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
import type { ViewLevel } from "@/definitions/agent.defn";
import {
  ATTACHMENT_MAX_MIB,
  ATTACHMENTS_PER_MESSAGE,
} from "@/definitions/attachment.defn";
import {
  isExternalData,
  type DeskDelivery,
  type DeskQueuedMessage,
} from "@/definitions/desk.defn";
import {
  type AttachmentUploads,
  useAttachmentUploads,
} from "@/hooks/useAttachmentUploads";
import { type DeskChat, type PendingMessage } from "@/hooks/useDeskChat";
import { orpc } from "@/lib/orpc";

import { AgentNamesContext, useCurrentAgentNames } from "./agentNamesContext";
import { ComposerAttachments } from "./Attachments";
import { AttentionBanner } from "./AttentionBanner";
import { ChatScroller, type ChatScrollerRow } from "./ChatScroller";
import { chatMessages, windowOffset } from "./chatState";
import { ChatStatus } from "./ChatStatus";
import { useSenderName } from "./QuotedMessages";
import { useLeveledRows } from "./useLeveledRows";
import { useViewLevel } from "./useViewLevel";
import { workingActivity } from "./workingActivity";
import { WorkingBar, type WorkingSubagent } from "./WorkingBar";

type AgentChatProps = {
  agentId: string;
  agentName: string;
  defaultLevel?: ViewLevel;
  archived?: boolean;
  reviveAction?: ReactNode;
  onMakeDefaultView: (level: ViewLevel) => Promise<unknown>;
  makingDefaultView: boolean;
  workingSubagents?: readonly WorkingSubagent[];
  ref?: Ref<AgentChatHandle>;
};

export type AgentChatHandle = {
  chooseView: (level: ViewLevel) => void;
  makeDefaultView: (level: ViewLevel) => void;
};

export function AgentChat({
  chat,
  agentId,
  agentName,
  archived = false,
  reviveAction,
  defaultLevel = "team",
  onMakeDefaultView,
  makingDefaultView,
  workingSubagents = [],
  ref,
}: AgentChatProps & { chat: DeskChat }) {
  const { t } = useLingui();
  const composer = useRef<HTMLTextAreaElement>(null);
  const uploads = useAttachmentUploads();
  const messages = chatMessages(chat.state);
  const [draft, setDraft] = useState("");
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const queryClient = useQueryClient();
  const newestEntry = chat.state.entries.at(-1)?.id;
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: orpc.desks.subagents.queryKey({ input: { agentId } }),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.desks.agentAttention.queryKey({ input: { agentId } }),
    });
  }, [newestEntry, agentId, queryClient]);
  const agentNames = useCurrentAgentNames();

  const send = (delivery: DeskDelivery) => {
    const text = draft.trim();
    if (uploads.uploading || uploads.failed) return;
    const attachments = uploads.uploaded();
    if (text === "" && attachments.length === 0) return;
    chat.send(text, attachments, delivery);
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

  const view = useViewLevel(agentId, defaultLevel);
  const [defaultViewFailure, setDefaultViewFailure] = useState<ViewLevel>();
  const {
    rows: leveledRows,
    anchor,
    setContainer,
    beforeLevelChange,
  } = useLeveledRows({
    messages,
    level: view.level,
    running: chat.state.running,
    agentLabel: agentName,
    keyOffset: windowOffset(chat.state, messages),
  });
  const rows: ChatScrollerRow[] = [
    ...leveledRows,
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
  const working =
    !archived && (chat.state.running || workingSubagents.length > 0);
  const showWorkingBar =
    working &&
    chat.connected &&
    chat.state.loaded &&
    chat.state.retry === undefined;
  const saveDefaultView = async (level: ViewLevel) => {
    setDefaultViewFailure(undefined);
    try {
      await onMakeDefaultView(level);
    } catch {
      setDefaultViewFailure(level);
      return false;
    }
    view.reset();
    return true;
  };
  useImperativeHandle(ref, () => ({
    chooseView: (level) => {
      beforeLevelChange();
      view.choose(level);
    },
    makeDefaultView: (level) => {
      void saveDefaultView(level);
    },
  }));

  return (
    <AgentNamesContext.Provider value={agentNames}>
      <div ref={setContainer} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {defaultViewFailure === undefined ? null : (
          <div className={cn(pageWidth, "shrink-0 pt-2")}>
            <InlineError
              message={t`The default view could not be saved.`}
              isRetrying={makingDefaultView}
              onRetry={() => {
                void saveDefaultView(defaultViewFailure);
              }}
            />
          </div>
        )}
        <ChatScroller
          label={t`Conversation`}
          rows={rows}
          anchor={anchor}
          earlier={
            chat.state.hasEarlier
              ? {
                  key: String(chat.state.entries[0]?.id),
                  load: chat.loadEarlier,
                }
              : undefined
          }
          empty={
            empty ? (
              <EmptyState
                title={archived ? t`No messages.` : t`No messages yet.`}
                description={
                  archived ? undefined : t`Write the first message below.`
                }
              />
            ) : undefined
          }
        />
        {showWorkingBar ? (
          <WorkingBar
            activity={workingActivity(messages, chat.state.running)}
            subagents={workingSubagents}
          />
        ) : (
          <div className={pageWidth}>
            <ChatStatus
              state={chat.state}
              connected={chat.connected}
              lastMessage={messages.at(-1)}
            />
          </div>
        )}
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
          <>
            <div className={cn(pageWidth, "empty:hidden")}>
              <AttentionBanner
                agentId={agentId}
                className="max-h-[40svh] overflow-y-auto border-t py-2.5"
              />
            </div>
            <ChatComposer
              formRef={form}
              composerRef={composer}
              agentName={agentName}
              draft={draft}
              onDraftChange={setDraft}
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
            />
          </>
        )}
      </div>
    </AgentNamesContext.Provider>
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
}) {
  const { t } = useLingui();
  const filePicker = useRef<HTMLInputElement>(null);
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
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          event.defaultPrevented ||
          !(event.target instanceof HTMLElement) ||
          event.target.closest("button, a, input, textarea, [role=button]")
        )
          return;
        event.preventDefault();
        composerRef?.current?.focus();
      }}
      className="shrink-0"
      aria-label={t`Write a message to ${agentName}`}
    >
      <div className={cn(pageWidth, "flex flex-col gap-2 pt-2 pb-4")}>
        {uploads.items.length === 0 ? null : (
          <ComposerAttachments
            items={uploads.items}
            onRemove={uploads.remove}
            onRetry={uploads.retry}
          />
        )}
        <InputGroup
          className={cn(
            "rounded-md bg-background",
            dragging && "outline-2 outline-offset-2 outline-ring",
          )}
        >
          <p id="agent-chat-recipient" className="sr-only">
            <Trans>Message to {agentName}</Trans>
          </p>
          <Label htmlFor="agent-chat-message" className="sr-only">
            <Trans>Your message</Trans>
          </Label>
          <InputGroupAddon align="inline-start">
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
          </InputGroupAddon>
          <InputGroupTextarea
            id="agent-chat-message"
            ref={composerRef}
            value={draft}
            onChange={(event) => {
              onDraftChange(event.target.value);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            placeholder={t`Write a message`}
            enterKeyHint="enter"
            className="max-h-48 min-h-11 px-2 py-2.5"
            aria-describedby="agent-chat-recipient agent-chat-hint"
          />
          <InputGroupAddon align="inline-end" className="gap-1">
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
  if (from && isExternalData(from)) {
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
      context={from?.type === "external" ? from.linked?.context : undefined}
      note={
        sender === undefined ? (
          waiting
        ) : (
          <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <span className="text-right [overflow-wrap:anywhere]">
              {sender}
            </span>
            {waiting}
          </span>
        )
      }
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
