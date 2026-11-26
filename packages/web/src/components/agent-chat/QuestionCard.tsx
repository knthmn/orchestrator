import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { QuestionDto } from "@/definitions/question.defn";
import { orpc } from "@/lib/orpc";

import { ChatMarkdown } from "./ChatMarkdown";
import { QuotedDeskMessages } from "./QuotedMessages";

export function QuestionCard({
  agentId,
  agentLabel,
  question,
  fallbackText,
  onActivity,
}: {
  agentId: string | undefined;
  agentLabel: string;
  question: QuestionDto | undefined;
  fallbackText: string;
  onActivity?: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [conflict, setConflict] = useState<string>();
  const [emptyHint, setEmptyHint] = useState(false);
  const [justAnswered, setJustAnswered] = useState(false);
  const [byOption, setByOption] = useState(false);
  const outcome = useRef<HTMLParagraphElement>(null);
  const textId = useId();
  const answer = useMutation(
    orpc.desks.send.mutationOptions({
      onSuccess: () => {
        setDraft("");
        setConflict(undefined);
        setJustAnswered(true);
      },
      onError: (error) => {
        if (isDefinedError(error) && error.code === "QUESTION_CLOSED") {
          const by = error.data.answeredBy;
          const withdrawn = error.data.state === "withdrawn";
          setConflict(
            byOption
              ? withdrawn
                ? t`The agent withdrew this question.`
                : by === null
                  ? t`Someone answered this question first.`
                  : t`${by} answered this question first.`
              : withdrawn
                ? t`The agent withdrew this question. Your text is still in the box.`
                : by === null
                  ? t`Someone answered this question first. Your text is still in the box.`
                  : t`${by} answered this question first. Your text is still in the box.`,
          );
        }
      },
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.desks.openQuestions.key(),
        });
        if (agentId === undefined) return;
        await queryClient.invalidateQueries({
          queryKey: orpc.desks.questions.queryKey({ input: { agentId } }),
        });
      },
    }),
  );
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const state = question?.state ?? "open";
  const open =
    question !== undefined && agentId !== undefined && state === "open";
  useEffect(() => {
    if (justAnswered && state !== "open") outcome.current?.focus();
  }, [justAnswered, state]);
  const send = (text: string, fromOption: boolean) => {
    if (question === undefined || agentId === undefined) return;
    onActivity?.();
    setByOption(fromOption);
    if (text.trim() === "") {
      setEmptyHint(true);
      return;
    }
    setEmptyHint(false);
    answer.mutate({
      agentId,
      answers: question.id,
      content: text.trim(),
      requestId: crypto.randomUUID(),
    });
  };
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    send(draft, false);
  };
  const asked =
    question === undefined ? undefined : format.format(question.askedAt);
  const answeredBy = question?.answeredBy ?? "";
  const answeredAt =
    question?.closedAt == null ? undefined : format.format(question.closedAt);
  return (
    <article
      aria-label={t`Question from ${agentLabel}`}
      className="flex max-w-full flex-col gap-1 sm:max-w-[80%]"
    >
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          <Trans>Question</Trans>
        </span>
        <span className="text-foreground">{agentLabel}</span>
        {asked === undefined ? null : <span>{asked}</span>}
      </p>
      <div
        className={cn(
          "rounded-xl border px-4 py-3 text-sm",
          open
            ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30"
            : "bg-muted/40",
        )}
      >
        <ChatMarkdown text={question?.question ?? fallbackText} />
        {question === undefined ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <Trans>The state of this question is not loaded.</Trans>
          </p>
        ) : (
          <QuotedDeskMessages quotes={question.quotes} />
        )}
        {state === "answered" && question !== undefined ? (
          <div className="mt-2 space-y-1">
            <p
              ref={outcome}
              tabIndex={-1}
              className="text-xs text-muted-foreground outline-none"
            >
              {answeredAt === undefined ? (
                <Trans>Answered by {answeredBy}</Trans>
              ) : (
                <Trans>
                  Answered by {answeredBy} · {answeredAt}
                </Trans>
              )}
            </p>
            <p className="rounded-md border bg-background px-2 py-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
              {question.answer}
            </p>
          </div>
        ) : state === "withdrawn" ? (
          <p
            ref={outcome}
            tabIndex={-1}
            className="mt-2 text-xs text-muted-foreground italic outline-none"
          >
            <Trans>Withdrawn by the agent</Trans>
          </p>
        ) : open ? (
          <div className="mt-3 space-y-2">
            {question.options.length === 0 ? null : (
              <div className="flex flex-wrap gap-2">
                {question.options.map((option) => (
                  <Button
                    key={option}
                    variant="outline"
                    size="sm"
                    className="pointer-coarse:h-11"
                    disabled={answer.isPending}
                    onClick={() => {
                      send(option, true);
                    }}
                  >
                    {option}
                  </Button>
                ))}
              </div>
            )}
            {question.freeText ? (
              <form onSubmit={onSubmit} className="space-y-1">
                <label
                  htmlFor={textId}
                  className="block text-xs font-medium text-foreground"
                >
                  <Trans>Your answer</Trans>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Textarea
                    id={textId}
                    rows={1}
                    value={draft}
                    className="min-h-9 flex-1 bg-background"
                    onChange={(event) => {
                      onActivity?.();
                      setDraft(event.target.value);
                    }}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="pointer-coarse:h-11"
                    isPending={answer.isPending}
                  >
                    <Trans>Answer</Trans>
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ) : null}
        {!open && draft.trim() !== "" ? (
          <div className="mt-2 space-y-1">
            <label
              htmlFor={textId}
              className="block text-xs font-medium text-foreground"
            >
              <Trans>Your unsent answer</Trans>
            </label>
            <Textarea
              id={textId}
              readOnly
              rows={2}
              value={draft}
              className="bg-background"
            />
          </div>
        ) : null}
        {emptyHint ? (
          <p role="status" className="mt-2 text-sm text-destructive">
            <Trans>Write an answer first.</Trans>
          </p>
        ) : null}
        {conflict === undefined ? null : (
          <p role="status" className="mt-2 text-sm text-destructive">
            {conflict}
          </p>
        )}
        {answer.isError && conflict === undefined ? (
          <p role="status" className="mt-2 text-sm text-destructive">
            <Trans>The answer was not sent. Try again.</Trans>
          </p>
        ) : null}
      </div>
    </article>
  );
}
