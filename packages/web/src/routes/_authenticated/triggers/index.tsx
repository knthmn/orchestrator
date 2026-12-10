import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";

import { Page, PageHeader } from "@/components/page/Page";
import { ScopeFilter } from "@/components/scope/ScopeFilter";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";
import {
  browserTimeZone,
  describeSchedule,
  waitsForResume,
} from "@/lib/triggerSchedule";

import { DeleteTriggerDialog } from "./-trigger/DeleteTriggerDialog";
import { REFRESH_MS } from "./-trigger/refresh";

export const Route = createFileRoute("/_authenticated/triggers/")({
  component: TriggersPage,
  validateSearch: z.object({ scope: z.string().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Triggers`) }] }),
});

function TriggersPage() {
  const { t } = useLingui();
  const list = useQuery({
    ...orpc.triggers.list.queryOptions(),
    refetchInterval: REFRESH_MS,
  });
  const [deleting, setDeleting] = useState<TriggerDto>();
  const [notice, setNotice] = useState("");
  const newLinkRef = useRef<HTMLAnchorElement>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopesById = new Map(scopeList.map((scope) => [scope.id, scope]));
  const filterScope = scopeList.find((scope) => scope.slug === search.scope);
  const all = list.data?.triggers ?? [];
  const triggers =
    search.scope === undefined
      ? all
      : all.filter((trigger) => trigger.scopeId === filterScope?.id);

  return (
    <Page>
      <PageHeader
        title={<Trans>Triggers</Trans>}
        description={
          <Trans>
            Triggers wake agents with a message on their desk, once or on a
            schedule. A handler can check a service first and decide whom to
            wake.
          </Trans>
        }
        actions={
          <Link
            ref={newLinkRef}
            to="/triggers/new"
            className={buttonVariants()}
          >
            <PlusIcon aria-hidden />
            <Trans>New trigger</Trans>
          </Link>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      <ScopeFilter
        scopes={scopeList}
        value={search.scope}
        onValueChange={(scope) => {
          void navigate({ search: scope === undefined ? {} : { scope } });
        }}
      />
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The triggers could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the triggers</Trans>
        </p>
      ) : triggers.length === 0 && all.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No triggers in this scope. Choose another scope, or create one.
          </Trans>
        </p>
      ) : triggers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No triggers yet. Create one, or ask an agent to set a reminder for
            itself.
          </Trans>
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {triggers.map((trigger) => (
            <TriggerRow
              key={trigger.id}
              trigger={trigger}
              scope={scopesById.get(trigger.scopeId)}
              onDelete={() => {
                setNotice("");
                setDeleting(trigger);
              }}
              onNotice={setNotice}
            />
          ))}
        </ul>
      )}
      {deleting === undefined ? null : (
        <DeleteTriggerDialog
          key={deleting.id}
          trigger={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
          onDeleted={(name) => {
            setDeleting(undefined);
            setNotice(t`Deleted the trigger ${name}.`);
            requestAnimationFrame(() => {
              newLinkRef.current?.focus();
            });
          }}
        />
      )}
    </Page>
  );
}

function TriggerRow({
  trigger,
  scope,
  onDelete,
  onNotice,
}: {
  trigger: TriggerDto;
  scope: ScopeDto | undefined;
  onDelete: () => void;
  onNotice: (notice: string) => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const statusLabel = useRunStatusLabel();
  const name = trigger.name;
  const onSuccess = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
  };
  const pause = useMutation(
    orpc.triggers.pause.mutationOptions({
      onSuccess: async () => {
        await onSuccess();
        onNotice(t`Paused the trigger ${name}.`);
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
        onNotice(t`Resumed the trigger ${name}.`);
      },
    }),
  );
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const url = trigger.webhook?.url ?? "";
  const rule =
    trigger.schedule === null
      ? t`Webhook: ${url}`
      : describeSchedule(trigger.schedule, {
          locale: i18n.locale,
          timeZone: browserTimeZone(),
        });
  const targets = trigger.targets.map((target) => target.name).join(", ");
  const next =
    trigger.nextRunAt === null || trigger.paused
      ? undefined
      : format.format(trigger.nextRunAt);
  const lastStatus = statusLabel(trigger.lastRunStatus);
  const last =
    trigger.lastRunAt === null ? undefined : format.format(trigger.lastRunAt);

  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <Link
            to="/triggers/$triggerId"
            params={{ triggerId: trigger.id }}
            className="font-mono font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          {trigger.paused ? (
            <span className="rounded bg-muted px-1.5 text-xs">
              <Trans>Paused</Trans>
            </span>
          ) : null}
          {trigger.done ? (
            <span className="rounded bg-muted px-1.5 text-xs">
              <Trans>Done</Trans>
            </span>
          ) : null}
          {(pause.isError && !trigger.done) || resume.isError ? (
            <span role="alert" className="text-xs text-destructive">
              {pause.isError && !trigger.done ? (
                <Trans>The trigger could not be paused. Try again.</Trans>
              ) : (
                <Trans>The trigger could not be resumed. Try again.</Trans>
              )}
            </span>
          ) : null}
          {trigger.failing ? (
            <span className="rounded bg-destructive/10 px-1.5 text-xs text-destructive">
              <Trans>Failing</Trans>
            </span>
          ) : null}
        </p>
        <p
          className="text-sm break-words"
          title={
            trigger.schedule?.type === "cron"
              ? trigger.schedule.cron
              : undefined
          }
        >
          {rule}
        </p>
        <p className="text-sm text-muted-foreground">
          <Trans>
            Scope <ScopeLink scope={scope} />
          </Trans>
          {" · "}
          <Trans>Wakes {targets}</Trans>
          {" · "}
          {trigger.done ? (
            <Trans>Done</Trans>
          ) : next === undefined ? (
            <Trans>No next run</Trans>
          ) : (
            <Trans>Next run {next}</Trans>
          )}
          {" · "}
          {last === undefined ? (
            lastStatus
          ) : (
            <Trans>
              Last run {last}: {lastStatus}
            </Trans>
          )}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Actions for ${name}`}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {trigger.done && !trigger.paused ? null : trigger.paused ||
            waitsForResume(trigger) ? (
            <DropdownMenuItem
              onClick={() => {
                resume.mutate({ triggerId: trigger.id });
              }}
            >
              <Trans>Resume</Trans>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              onClick={() => {
                pause.mutate({ triggerId: trigger.id });
              }}
            >
              <Trans>Pause</Trans>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trans>Delete trigger</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
