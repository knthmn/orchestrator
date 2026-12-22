import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { Fact, Facts } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Page, PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { AgentTriggerView } from "./-trigger/AgentTriggerView";
import { ClearStateDialog } from "./-trigger/ClearStateDialog";
import { DeleteTriggerDialog } from "./-trigger/DeleteTriggerDialog";
import { REFRESH_MS } from "./-trigger/refresh";
import { RunDetails } from "./-trigger/RunDetails";
import { Runs } from "./-trigger/Runs";
import { TriggerState, TriggerToggle } from "./-trigger/TriggerControls";
import {
  STARTER_HANDLER,
  TriggerForm,
  WEBHOOK_STARTER_HANDLER,
} from "./-trigger/TriggerForm";
import { WebhookPanel } from "./-trigger/WebhookPanel";

export const Route = createFileRoute("/_authenticated/triggers/$triggerId")({
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) =>
        orpc.triggers.get.queryOptions({
          input: { triggerId: params["triggerId"] ?? "" },
        }),
      crumbs: ({ i18n, data }) => [
        { label: data?.name, fallback: i18n._(msg`Trigger`) },
      ],
    }),
  },
  component: TriggerPage,
});

function TriggerPage() {
  const { t } = useLingui();
  const { triggerId } = Route.useParams();
  const query = useQuery({
    ...orpc.triggers.get.queryOptions({ input: { triggerId } }),
    refetchInterval: REFRESH_MS,
  });
  return (
    <Page>
      {query.isError ? (
        <ErrorState
          message={t`The trigger could not be loaded. It may have been deleted.`}
          onRetry={() => {
            void query.refetch();
          }}
          isRetrying={query.isFetching}
        />
      ) : query.isPending ? (
        <SkeletonRows label={t`Loading trigger`} />
      ) : (
        <TriggerDetails key={query.data.id} trigger={query.data} />
      )}
    </Page>
  );
}

function TriggerDetails({ trigger }: { trigger: TriggerDto }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [handler, setHandler] = useState(
    trigger.handler ??
      (trigger.kind === "webhook" ? WEBHOOK_STARTER_HANDLER : STARTER_HANDLER),
  );
  const [deleting, setDeleting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const testButtonRef = useRef<HTMLButtonElement>(null);
  const [notice, setNotice] = useState("");
  const test = useMutation(orpc.triggers.test.mutationOptions());
  const name = trigger.name;
  const testCount = test.data?.messages.length ?? 0;
  const runTest = () => {
    if (!test.isPending)
      test.mutate({
        triggerId: trigger.id,
        ...(trigger.handler === null ? {} : { handler }),
      });
  };
  const testSummary =
    test.data?.error == null
      ? t`${plural(testCount, { one: "Test finished with # message.", other: "Test finished with # messages." })}`
      : t`Test failed.`;

  return (
    <>
      <PageHeader
        title={trigger.name}
        menu={
          <>
            <DropdownMenuItem
              disabled={trigger.state === null}
              onClick={() => {
                setClearing(true);
              }}
            >
              <Trans>Clear state</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setDeleting(true);
              }}
            >
              <Trans>Delete trigger</Trans>
            </DropdownMenuItem>
          </>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Facts>
          <Fact label={<Trans>State</Trans>}>
            <TriggerState trigger={trigger} />
          </Fact>
          <Fact label={<Trans>Next run</Trans>}>
            {trigger.nextRunAt === null || trigger.paused || trigger.done ? (
              <span className="text-muted-foreground">
                {trigger.kind === "webhook" ? t`On request` : t`Not scheduled`}
              </span>
            ) : (
              <RelativeTime date={trigger.nextRunAt} />
            )}
          </Fact>
          <Fact label={<Trans>Last run</Trans>}>
            {trigger.lastRunAt === null ? (
              t`Never`
            ) : (
              <RelativeTime date={trigger.lastRunAt} />
            )}
          </Fact>
        </Facts>
        <TriggerToggle trigger={trigger} />
      </div>
      {trigger.done ? (
        <div className="space-y-1 border-y py-3 text-sm">
          <p>
            <Trans>
              Done: this one-off trigger ran and will not run again.
            </Trans>
          </p>
          <p className="text-muted-foreground">
            {trigger.paused ? (
              <Trans>
                To run it again, resume it, then set a new time below and save.
              </Trans>
            ) : (
              <Trans>To run it again, set a new time below and save.</Trans>
            )}
          </p>
        </div>
      ) : null}
      {trigger.failing ? (
        <div role="alert" className="space-y-2 border-y py-3">
          <TriggerState trigger={trigger} />
          <p className="text-sm break-words text-failed">
            {trigger.lastRunError ??
              t`The last run failed. Read its error in Runs.`}
          </p>
        </div>
      ) : null}
      {trigger.webhook === null ? null : (
        <WebhookPanel
          triggerId={trigger.id}
          webhook={trigger.webhook}
          ownedByPerson={trigger.owner === null}
          onTest={(requestId) => {
            if (!test.isPending)
              test.mutate({ triggerId: trigger.id, handler, requestId });
          }}
        />
      )}
      <Section title={<Trans>Configuration</Trans>}>
        {trigger.owner === null ? (
          <TriggerForm
            trigger={trigger}
            triggerKind={trigger.kind}
            handler={handler}
            onHandlerChange={setHandler}
            onSaved={(saved) => {
              const savedName = saved.name;
              setNotice(t`Saved the trigger ${savedName}.`);
            }}
          />
        ) : (
          <AgentTriggerView trigger={{ ...trigger, owner: trigger.owner }} />
        )}
      </Section>
      <Section
        title={<Trans>Test</Trans>}
        action={
          <Button
            ref={testButtonRef}
            variant="ghost"
            isPending={test.isPending}
            onClick={runTest}
          >
            <Trans>Run test</Trans>
          </Button>
        }
      >
        <p className="text-sm text-muted-foreground">
          <Trans>
            Runs the handler in the editor with the saved state, hosts and
            secrets. It delivers nothing and saves no state.
          </Trans>
        </p>
        {test.isError ? (
          <ErrorState
            message={t`The test could not run.`}
            onRetry={() => {
              if (!test.isPending && test.variables !== undefined)
                test.mutate(test.variables);
            }}
            isRetrying={test.isPending}
          />
        ) : null}
        <p role="status" className="sr-only">
          {test.isSuccess ? testSummary : ""}
        </p>
        {test.data === undefined ? null : (
          <div className="mt-4">
            <RunDetails {...test.data} />
          </div>
        )}
      </Section>
      <Section title={<Trans>State</Trans>}>
        {trigger.state === null ? (
          <EmptyState
            title={t`No saved state`}
            description={t`A handler can return state to keep it for its next run.`}
          />
        ) : (
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
            {JSON.stringify(trigger.state, null, 2)}
          </pre>
        )}
      </Section>
      <Runs triggerId={trigger.id} />
      {clearing ? (
        <ClearStateDialog
          trigger={trigger}
          onClose={() => {
            setClearing(false);
          }}
          onCleared={() => {
            setClearing(false);
            requestAnimationFrame(() => {
              testButtonRef.current?.focus();
            });
            setNotice(t`Cleared the state of ${name}.`);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteTriggerDialog
          trigger={trigger}
          onClose={() => {
            setDeleting(false);
          }}
          onDeleted={() => {
            void queryClient.invalidateQueries({
              queryKey: orpc.triggers.key(),
            });
            void navigate({ to: "/triggers", ignoreBlocker: true });
          }}
        />
      ) : null}
    </>
  );
}
