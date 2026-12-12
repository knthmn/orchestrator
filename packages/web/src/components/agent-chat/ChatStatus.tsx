import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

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
  // How the run that just ended answered: its answer is the last message.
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
          transcript ? (
            <Trans>Loading the transcript</Trans>
          ) : (
            <Trans>Loading the conversation</Trans>
          )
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
            transcript ? (
              <Trans>
                No answer: the subagent’s pool has no available model. Configure
                it in{" "}
                <Link to="/settings/models" className="underline">
                  Model providers
                </Link>
                .
              </Trans>
            ) : (
              <Trans>
                No answer: the agent’s pool has no available model. Configure it
                in{" "}
                <Link to="/settings/models" className="underline">
                  Model providers
                </Link>
                , then send the message again.
              </Trans>
            )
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
