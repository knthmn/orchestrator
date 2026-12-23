import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { SkeletonRows } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";

import type { ChatMessage, ChatState } from "./chatState";

/**
 * What the chat or transcript is doing, with the last failure. A transcript
 * cannot send messages, so its texts do not ask to send again.
 */
export function ChatStatus({
  state,
  connected,
  lastMessage,
  transcript = false,
}: {
  state: ChatState;
  connected: boolean;
  lastMessage: ChatMessage | undefined;
  transcript?: boolean;
}) {
  const { t } = useLingui();
  const ended =
    state.runEnded &&
    !state.running &&
    state.failure === undefined &&
    lastMessage?.role === "assistant"
      ? lastMessage.status
      : undefined;
  const { failure } = state;
  const retryAttempt = state.retry?.attempt;
  return (
    <>
      <div
        role="status"
        className="pt-1 text-sm text-muted-foreground empty:pt-0"
      >
        {!connected ? (
          <Trans>Connection lost. Reconnecting.</Trans>
        ) : !state.loaded ? (
          <SkeletonRows
            rows={3}
            label={
              transcript
                ? t`Loading the transcript`
                : t`Loading the conversation`
            }
          />
        ) : state.retry !== undefined ? (
          <Trans>
            The model did not answer. Trying again, attempt {retryAttempt}.
          </Trans>
        ) : state.running ? (
          <StateIndicator state="working">
            <Trans>Working</Trans>
          </StateIndicator>
        ) : ended === "done" ? (
          <Trans>Answer finished</Trans>
        ) : ended === "stopped" ? (
          <Trans>Answer stopped</Trans>
        ) : ended === "error" ? (
          <StateIndicator state="failed">
            <Trans>The answer failed</Trans>
          </StateIndicator>
        ) : null}
      </div>
      {failure === undefined ? null : (
        <div role="alert" className="text-sm text-destructive">
          {failure.reason === "no_model" ? (
            transcript ? (
              <Trans>
                No answer: the subagent’s model pool has no available model.
                Choose one in{" "}
                <Link to="/settings/models" className="underline">
                  Model providers
                </Link>
                .
              </Trans>
            ) : (
              <Trans>
                No answer: the agent’s model pool has no available model. Choose
                one in{" "}
                <Link to="/settings/models" className="underline">
                  Model providers
                </Link>
                , then send the message again.
              </Trans>
            )
          ) : failure.reason === "model_error" &&
            failure.detail?.startsWith("Compaction failed: ") ? (
            <>
              {failure.detail ===
              "Compaction failed: Summarization hit the token limit; the summary is incomplete" ? (
                <Trans>The conversation summary hit the token limit.</Trans>
              ) : (
                <Trans>The model could not summarize the conversation.</Trans>
              )}{" "}
              {transcript ? (
                <Trans>The history is intact.</Trans>
              ) : (
                <Trans>
                  The history is intact. Send a message to try again.
                </Trans>
              )}
            </>
          ) : transcript ? (
            <Trans>The subagent got no answer from its model.</Trans>
          ) : (
            <Trans>The message got no answer. Send it again.</Trans>
          )}
        </div>
      )}
    </>
  );
}
