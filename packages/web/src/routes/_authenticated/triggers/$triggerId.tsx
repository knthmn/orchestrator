import { msg, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CircleCheckIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Page, PageBackLink, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import type { TriggerDto, TriggerRunDto } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";
import { waitsForResume } from "@/lib/triggerSchedule";

import { ClearStateDialog } from "./-trigger/ClearStateDialog";
import { DeleteTriggerDialog } from "./-trigger/DeleteTriggerDialog";
import { REFRESH_MS } from "./-trigger/refresh";
import { RunDetails } from "./-trigger/RunDetails";
import {
  STARTER_HANDLER,
  TriggerForm,
  WEBHOOK_STARTER_HANDLER,
} from "./-trigger/TriggerForm";
import { WebhookPanel } from "./-trigger/WebhookPanel";

export const Route = createFileRoute("/_authenticated/triggers/$triggerId")({
  component: TriggerPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Trigger`) }] }),
});

function TriggerPage() {
  const { triggerId } = Route.useParams();
  const query = useQuery({
    ...orpc.triggers.get.queryOptions({ input: { triggerId } }),
    refetchInterval: REFRESH_MS,
  });

  return (
    <Page>
      {query.isError ? (
        <>
          <BackToTriggers />
          <p role="alert" className="text-sm text-destructive">
            <Trans>
              The trigger could not be loaded. It may have been deleted.
            </Trans>
          </p>
        </>
      ) : query.isPending ? (
        <>
          <BackToTriggers />
          <p role="status" className="text-sm text-muted-foreground">
            <Trans>Loading the trigger</Trans>
          </p>
        </>
      ) : (
        <TriggerDetails key={query.data.id} trigger={query.data} />
      )}
    </Page>
  );
}

function BackToTriggers() {
  return (
    <PageBackLink to="/triggers">
      <Trans>Back to triggers</Trans>
    </PageBackLink>
  );
}

function TriggerDetails({ trigger }: { trigger: TriggerDto }) {
  const { t, i18n } = useLingui();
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
  const name = trigger.name;
  const onSuccess = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
  };
  const pause = useMutation(
    orpc.triggers.pause.mutationOptions({
      onSuccess: async () => {
        await onSuccess();
        setNotice(t`Paused the trigger ${name}.`);
      },
      onError: async () => {
        await onSuccess();
      },
    }),
  );
  const resume = useMutation(
    orpc.triggers.resume.mutationOptions({
      onSuccess: async () => {
        await onSuccess();
        setNotice(t`Resumed the trigger ${name}.`);
      },
    }),
  );
  const test = useMutation(orpc.triggers.test.mutationOptions());
  const testCount = test.data?.messages.length ?? 0;
  const lastRun =
    trigger.lastRunAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(trigger.lastRunAt);
  const testSummary =
    test.data?.error == null
      ? t`${plural(testCount, {
          one: "Test finished with # message.",
          other: "Test finished with # messages.",
        })}`
      : t`Test failed.`;

  return (
    <>
      <PageHeader
        above={<BackToTriggers />}
        title={name}
        headingProps={{ className: "font-mono" }}
        actions={
          <>
            {trigger.done && !trigger.paused ? null : trigger.paused ||
              waitsForResume(trigger) ? (
              <Button
                variant="outline"
                isPending={resume.isPending}
                onClick={() => {
                  resume.mutate({ triggerId: trigger.id });
                }}
              >
                <Trans>Resume</Trans>
              </Button>
            ) : (
              <Button
                variant="outline"
                isPending={pause.isPending}
                onClick={() => {
                  pause.mutate({ triggerId: trigger.id });
                }}
              >
                <Trans>Pause</Trans>
              </Button>
            )}
            <Button
              variant="destructive"
              onClick={() => {
                setDeleting(true);
              }}
            >
              <Trans>Delete trigger</Trans>
            </Button>
          </>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      {(pause.isError && !trigger.done) || resume.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {pause.isError && !trigger.done ? (
            <Trans>The trigger could not be paused. Try again.</Trans>
          ) : (
            <Trans>The trigger could not be resumed. Try again.</Trans>
          )}
        </p>
      ) : null}
      {trigger.done ? (
        <p className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-sm">
          <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {lastRun === undefined ? (
              <Trans>
                Done: this one-off trigger ran and will not run again.
              </Trans>
            ) : (
              <Trans>
                Done: this one-off trigger ran on {lastRun} and will not run
                again.
              </Trans>
            )}{" "}
            {trigger.paused ? (
              <Trans>
                To run it again, resume it, then set a new time below and save.
              </Trans>
            ) : (
              <Trans>To run it again, set a new time below and save.</Trans>
            )}
          </span>
        </p>
      ) : null}
      {trigger.failing ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>
            The last run failed. Read its error below, then fix the handler.
          </Trans>
        </p>
      ) : null}

      {trigger.webhook === null ? null : (
        <WebhookPanel
          triggerId={trigger.id}
          webhook={trigger.webhook}
          onTest={(requestId) => {
            test.mutate({ triggerId: trigger.id, handler, requestId });
          }}
        />
      )}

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

      <section className="space-y-3 rounded-md border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">
            <Trans>Test</Trans>
          </h2>
          <Button
            ref={testButtonRef}
            variant="outline"
            isPending={test.isPending}
            onClick={() => {
              test.mutate({
                triggerId: trigger.id,
                ...(trigger.handler === null ? {} : { handler }),
              });
            }}
          >
            <Trans>Run a test</Trans>
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          <Trans>
            Runs the handler in the editor now, with the saved state, hosts and
            secrets. It delivers nothing and saves no state.
          </Trans>
        </p>
        {test.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The test could not run. Try again.</Trans>
          </p>
        ) : null}
        <p role="status" className="sr-only">
          {test.isSuccess ? testSummary : ""}
        </p>
        {test.data === undefined ? null : <RunDetails {...test.data} />}
      </section>

      <section className="space-y-3 rounded-md border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">
            <Trans>State</Trans>
          </h2>
          <Button
            variant="outline"
            disabled={trigger.state === null}
            onClick={() => {
              setClearing(true);
            }}
          >
            <Trans>Clear state</Trans>
          </Button>
        </div>
        {trigger.state === null ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No state. A handler can return state to keep it for its next run.
            </Trans>
          </p>
        ) : (
          <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">
            {JSON.stringify(trigger.state, null, 2)}
          </pre>
        )}
      </section>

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
            void navigate({ to: "/triggers", ignoreBlocker: true });
          }}
        />
      ) : null}
    </>
  );
}

function Runs({ triggerId }: { triggerId: string }) {
  const runs = useQuery({
    ...orpc.triggers.runs.queryOptions({ input: { triggerId, limit: 20 } }),
    refetchInterval: REFRESH_MS,
  });
  const list = runs.data?.runs ?? [];
  return (
    <section className="space-y-3">
      <h2 className="font-medium">
        <Trans>Runs</Trans>
      </h2>
      {runs.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The runs could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No runs yet. Runs appear here after the next scheduled time.
          </Trans>
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {list.map((run) => (
            <RunItem key={run.id} run={run} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RunItem({ run }: { run: TriggerRunDto }) {
  const { i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(run.startedAt);
  const status = statusLabel(run.status);
  const count = run.messages.length;
  const runId = run.id;
  return (
    <li className="px-4 py-2">
      <details>
        <summary className="cursor-pointer text-sm">
          <span className={run.status === "failed" ? "text-destructive" : ""}>
            {status}
          </span>{" "}
          · {time} · <Plural value={count} one="# message" other="# messages" />{" "}
          · <Trans>ID {runId}</Trans>
        </summary>
        <div className="pt-2">
          <RunDetails
            messages={run.messages}
            newState={run.newState}
            error={run.error}
            log={run.log}
            response={run.response}
          />
        </div>
      </details>
    </li>
  );
}
