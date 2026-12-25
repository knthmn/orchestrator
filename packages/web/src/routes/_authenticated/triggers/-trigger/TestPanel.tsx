import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PlayIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ErrorState } from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { formatExactTime } from "@/components/ui/relative-time";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type {
  TriggerDto,
  TriggerTestDto,
  TriggerTestInput,
} from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { REFRESH_MS } from "./refresh";
import { RunDetails } from "./RunDetails";
import { type SaveError, useSaveErrors } from "./useSaveErrors";

export type TestRequest = "latest" | "empty" | { id: string; at: Date };

export type TestDraft = Omit<TriggerTestInput, "triggerId" | "requestId">;

export function TestPanel({
  trigger,
  draft,
  warnings,
  request,
  onRequestChange,
}: {
  trigger: TriggerDto;
  draft?: () => TestDraft | undefined;
  warnings?: ReactNode;
  request: TestRequest;
  onRequestChange: (request: TestRequest) => void;
}) {
  const isWebhook = trigger.kind === "webhook";
  const history = useQuery({
    ...orpc.triggers.history.queryOptions({
      input: { triggerId: trigger.id },
    }),
    enabled: isWebhook,
    refetchInterval: REFRESH_MS,
  });
  const latest = history.data?.entries[0];
  const test = useMutation(orpc.triggers.test.mutationOptions());
  const requestId =
    typeof request === "object"
      ? request.id
      : request === "latest"
        ? latest?.id
        : undefined;
  const run = () => {
    if (test.isPending) return;
    const changes = draft === undefined ? {} : draft();
    if (changes === undefined) return;
    test.mutate({
      triggerId: trigger.id,
      ...changes,
      ...(isWebhook && requestId !== undefined ? { requestId } : {}),
    });
  };
  const hasSecrets =
    trigger.secretKeys.length > 0 || trigger.privateSecrets.length > 0;
  return (
    <Section title={<Trans>Test</Trans>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {hasSecrets ? (
            <Trans>
              Wakes nobody and saves nothing. Its web requests are real and can
              carry the saved secrets.
            </Trans>
          ) : (
            <Trans>
              Wakes nobody and saves nothing. Its web requests are real.
            </Trans>
          )}
        </p>
        {warnings}
        <div className="flex flex-wrap items-center gap-2">
          {isWebhook ? (
            <RequestSelect
              request={request}
              hasLatest={latest !== undefined}
              onChange={onRequestChange}
            />
          ) : null}
          <Button
            variant="outline"
            isPending={test.isPending}
            disabled={isWebhook && history.isPending}
            onClick={run}
          >
            <PlayIcon aria-hidden />
            <Trans>Run test</Trans>
          </Button>
        </div>
        <TestOutcome test={test} onRetry={run} />
      </div>
    </Section>
  );
}

export function TestOutcome({
  test,
  onRetry,
}: {
  test: {
    data: TriggerTestDto | undefined;
    error: SaveError | null;
    isPending: boolean;
  };
  onRetry: () => void;
}) {
  const { t } = useLingui();
  const { other: _, ...problems } = useSaveErrors()(test.error);
  const problem = Object.values(problems).join(" ");
  const count = test.data?.messages.length ?? 0;
  const summary =
    test.data?.error == null
      ? t`${plural(count, { one: "Test finished with # message.", other: "Test finished with # messages." })}`
      : t`Test failed.`;
  return (
    <>
      {test.error === null ? null : (
        <ErrorState
          message={problem === "" ? t`The test could not run.` : problem}
          onRetry={onRetry}
          isRetrying={test.isPending}
        />
      )}
      <p role="status" className="sr-only">
        {test.data === undefined ? "" : summary}
      </p>
      {test.data === undefined ? null : (
        <div className="border-t pt-4">
          <RunDetails isTest {...test.data} />
        </div>
      )}
    </>
  );
}

function RequestSelect({
  request,
  hasLatest,
  onChange,
}: {
  request: TestRequest;
  hasLatest: boolean;
  onChange: (request: TestRequest) => void;
}) {
  const { t, i18n } = useLingui();
  const chosen = typeof request === "object" ? request : undefined;
  const value =
    chosen !== undefined
      ? "chosen"
      : request === "latest" && hasLatest
        ? "latest"
        : "empty";
  const time =
    chosen === undefined ? "" : formatExactTime(i18n.locale, chosen.at);
  return (
    <SearchableSelect<"chosen" | "latest" | "empty">
      search={false}
      required
      label={t`Request`}
      className="w-64 max-w-full"
      value={value}
      options={[
        ...(chosen === undefined
          ? []
          : [{ value: "chosen" as const, label: t`Request of ${time}` }]),
        ...(hasLatest
          ? [{ value: "latest" as const, label: t`Latest request` }]
          : []),
        { value: "empty", label: t`Empty JSON request` },
      ]}
      onValueChange={(next) => {
        if (next === "latest" || next === "empty") onChange(next);
      }}
    />
  );
}
