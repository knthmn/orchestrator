import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";

import { QuestionCard } from "@/components/agent-chat/QuestionCard";
import { useOpenQuestions } from "@/components/agent-questions/useOpenQuestions";
import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FilterSelect } from "@/components/ui/option-select";
import type { OpenQuestionDto } from "@/definitions/question.defn";
import { QUESTIONS_SHOWN_MAX } from "@/definitions/question.defn";
import { orpc } from "@/lib/orpc";
import { isWithin, scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

export function InboxPage({
  scope,
  onScopeChange,
}: {
  scope: string | undefined;
  onScopeChange: (scope: string | undefined) => void;
}) {
  const { t } = useLingui();
  const scopeFieldId = useId();
  const open = useOpenQuestions();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopeId =
    scope === undefined
      ? undefined
      : scopeList.find((item) => item.slug === scope)?.id;
  const unknownScope =
    scope !== undefined && scopes.isSuccess && scopeId === undefined;
  const listShown = scope === undefined || scopeId !== undefined;
  const scopeNames = new Map(scopeList.map((item) => [item.id, item.name]));
  const [touched, setTouched] = useState<ReadonlyMap<string, OpenQuestionDto>>(
    new Map(),
  );
  const openList = open.data?.questions ?? [];
  const openIds = new Set(openList.map((question) => question.id));
  const inScope = (question: OpenQuestionDto) =>
    scopeId === undefined || isWithin(scopeList, question.scopeId, scopeId);
  const openShown = openList.filter(inScope);
  const questions = [
    ...openShown,
    ...[...touched.values()].filter(
      (question) => !openIds.has(question.id) && inScope(question),
    ),
  ].toSorted(
    (a, b) =>
      b.askedAt.getTime() - a.askedAt.getTime() || b.id.localeCompare(a.id),
  );
  const total = open.data?.total ?? 0;
  const count = scopeId === undefined ? total : openShown.length;
  const capped = total > QUESTIONS_SHOWN_MAX;
  const touch = (question: OpenQuestionDto) => {
    if (touched.has(question.id)) return;
    setTouched(new Map(touched).set(question.id, question));
  };
  const dismiss = (questionId: string) => {
    const index = questions.findIndex((item) => item.id === questionId);
    const neighbour = questions[index + 1] ?? questions[index - 1];
    setFocusAfter(neighbour?.id ?? "");
    const next = new Map(touched);
    next.delete(questionId);
    setTouched(next);
  };
  const [focusAfter, setFocusAfter] = useState<string>();
  const listRef = useRef<HTMLUListElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focusAfter === undefined) return;
    setFocusAfter(undefined);
    const row = [
      ...(listRef.current?.querySelectorAll<HTMLElement>("[data-question]") ??
        []),
    ].find((item) => item.dataset["question"] === focusAfter);
    (row ?? statusRef.current)?.focus();
  }, [focusAfter]);

  return (
    <Page>
      <PageHeader title={<Trans>Inbox</Trans>} />
      <p className="text-sm text-muted-foreground">
        <Trans>
          Questions that agents asked and nobody answered yet. Any signed-in
          user can answer; the first answer goes to the agent.
        </Trans>
      </p>
      <div className="space-y-1">
        <Label htmlFor={scopeFieldId}>
          <Trans>Scope</Trans>
        </Label>
        <FilterSelect
          id={scopeFieldId}
          className="w-auto min-w-40"
          value={scopeId === undefined && !unknownScope ? undefined : scope}
          allLabel={t`All scopes`}
          options={[
            ...scopeTree(scopeList).map((node) => ({
              value: node.scope.slug,
              label: scopeOptionLabel(node),
            })),
            ...(unknownScope
              ? [{ value: scope, label: t`Unknown scope ${scope}` }]
              : []),
          ]}
          onValueChange={onScopeChange}
        />
      </div>
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm text-muted-foreground outline-none"
      >
        {open.isSuccess && listShown ? (
          <Plural
            value={count}
            _0="No open questions."
            one="# open question"
            other="# open questions"
          />
        ) : null}
      </p>
      {open.isSuccess && listShown && capped ? (
        <p className="text-sm text-muted-foreground">
          <Trans>Only the newest {QUESTIONS_SHOWN_MAX} are listed.</Trans>
        </p>
      ) : null}
      {unknownScope ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            There is no scope {scope}. Choose a scope or show all scopes.
          </Trans>
        </p>
      ) : null}
      {open.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The questions could not be loaded. Reload the page.</Trans>
        </p>
      ) : null}
      <ul ref={listRef} className="divide-y rounded-md border empty:hidden">
        {(listShown ? questions : []).map((question) => {
          const agentName = question.agentName;
          const agentSlug = question.agentSlug;
          const closed = !openIds.has(question.id);
          return (
            <li
              key={question.id}
              data-question={question.id}
              tabIndex={-1}
              aria-label={t`Question from ${agentName}`}
              className="space-y-2 px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                <span className="font-medium">
                  <Trans>
                    {agentName} (@{agentSlug})
                  </Trans>
                </span>
                <span className="text-xs text-muted-foreground">
                  {scopeNames.get(question.scopeId) ?? ""}
                </span>
                <Link
                  to="/agents/$agentId"
                  params={{ agentId: question.agentId }}
                  hash={question.id}
                  className="ms-auto text-xs underline"
                >
                  <Trans>Open the desk of {agentName}</Trans>
                </Link>
              </p>
              <InboxQuestion
                question={question}
                closed={closed}
                onActivity={() => {
                  touch(question);
                }}
                onDismiss={() => {
                  dismiss(question.id);
                }}
              />
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

function InboxQuestion({
  question,
  closed,
  onActivity,
  onDismiss,
}: {
  question: OpenQuestionDto;
  closed: boolean;
  onActivity: () => void;
  onDismiss: () => void;
}) {
  const latestQuery = useQuery({
    ...orpc.desks.questions.queryOptions({
      input: { agentId: question.agentId },
    }),
    enabled: closed,
  });
  const latest = latestQuery.data?.questions.find(
    (item) => item.id === question.id,
  );
  const removable =
    closed &&
    (latest === undefined
      ? latestQuery.isError || latestQuery.isSuccess
      : latest.state !== "open");
  const shown = closed ? latest : question;
  return (
    <>
      <QuestionCard
        agentId={question.agentId}
        agentLabel={question.agentName}
        question={shown}
        fallbackText={question.question}
        onActivity={onActivity}
      />
      {!removable ? null : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onDismiss();
          }}
        >
          <Trans>Remove from the inbox</Trans>
        </Button>
      )}
    </>
  );
}
