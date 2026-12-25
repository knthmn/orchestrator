import { Trans, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
import {
  browserTimeZone,
  describeSchedule,
  waitsForResume,
} from "@/lib/triggerSchedule";

import { AgentLink, AgentLinks } from "./AgentLinks";
import { ClearStateDialog } from "./ClearStateDialog";
import { DeleteTriggerDialog } from "./DeleteTriggerDialog";
import { HandlerDetails, useHandlerTest } from "./HandlerDetails";
import { History } from "./History";
import { Row, Rows } from "./Rows";
import { TriggerState, TriggerToggle } from "./TriggerControls";
import { WebhookAddress, WebhookRows } from "./WebhookDetails";

export function TriggerDetails({
  trigger,
  issuedKey,
}: {
  trigger: TriggerDto;
  issuedKey?: string | undefined;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"clear" | "delete">();
  const [notice, setNotice] = useState("");
  const [failedJumps, setFailedJumps] = useState(0);
  const testButtonRef = useRef<HTMLButtonElement>(null);
  const test = useHandlerTest();
  const name = trigger.name;
  const isWebhook = trigger.webhook !== null;
  const hasState = trigger.state !== null && trigger.state !== undefined;
  const closeDialog = () => {
    setDialog(undefined);
  };
  return (
    <>
      <PageHeader
        title={trigger.name}
        status={<HeaderStatus trigger={trigger} />}
        actions={
          <>
            <TriggerToggle trigger={trigger} size="default" />
            {trigger.owner === null ? <EditLink trigger={trigger} /> : null}
          </>
        }
        menu={
          <>
            {trigger.handler === null ? null : (
              <DropdownMenuItem
                disabled={!hasState}
                onClick={() => {
                  setDialog("clear");
                }}
              >
                <Trans>Clear state</Trans>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setDialog("delete");
              }}
            >
              {isWebhook ? (
                <Trans>Delete webhook</Trans>
              ) : (
                <Trans>Delete trigger</Trans>
              )}
            </DropdownMenuItem>
          </>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      {trigger.failing ? (
        <Failure
          trigger={trigger}
          onOpen={() => {
            setFailedJumps(failedJumps + 1);
          }}
        />
      ) : null}
      {trigger.webhook === null ? null : (
        <WebhookAddress
          trigger={trigger}
          webhook={trigger.webhook}
          issuedKey={issuedKey}
        />
      )}
      <Rows>
        {trigger.schedule === null ? null : <ScheduleRow trigger={trigger} />}
        {trigger.webhook === null ? null : (
          <WebhookRows part="signing" webhook={trigger.webhook} />
        )}
        <Row label={<Trans>Wakes</Trans>}>
          <AgentLinks
            agentIds={trigger.targets.map((target) => target.agentId)}
          />
        </Row>
        {trigger.webhook === null ? null : (
          <WebhookRows part="rest" webhook={trigger.webhook} />
        )}
        {trigger.owner === null ? null : (
          <Row label={<Trans>Belongs to</Trans>}>
            <span className="inline-flex items-center gap-1.5">
              <AgentLink agentId={trigger.owner.agentId} />
              <InfoHint label={t`Belongs to`}>
                {isWebhook ? (
                  <Trans>
                    It runs with the agent&apos;s access. Nobody can edit it. To
                    change it, create a new webhook.
                  </Trans>
                ) : (
                  <Trans>
                    Only this agent can edit the trigger. It runs with the
                    agent&apos;s access.
                  </Trans>
                )}
              </InfoHint>
            </span>
          </Row>
        )}
      </Rows>
      {trigger.handler === null ? (
        <Section title={<Trans>Message</Trans>}>
          <p className="text-sm break-words whitespace-pre-wrap">
            {trigger.message}
          </p>
        </Section>
      ) : (
        <HandlerDetails
          trigger={trigger}
          request={test.request}
          onRequestChange={test.setRequest}
          testing={test.testing}
          onTestingChange={test.setTesting}
          testButtonRef={testButtonRef}
        />
      )}
      <History
        key={failedJumps}
        trigger={trigger}
        opensFailed={failedJumps > 0}
        onTestRequest={
          isWebhook
            ? (request) => {
                test.setRequest(request);
                test.setTesting(true);
                requestAnimationFrame(() => {
                  testButtonRef.current?.focus();
                });
              }
            : undefined
        }
      />
      {dialog === "clear" ? (
        <ClearStateDialog
          trigger={trigger}
          onClose={closeDialog}
          onCleared={() => {
            closeDialog();
            requestAnimationFrame(() => {
              testButtonRef.current?.focus();
            });
            setNotice(t`Cleared the state of ${name}.`);
          }}
        />
      ) : null}
      {dialog === "delete" ? (
        <DeleteTriggerDialog
          trigger={trigger}
          onClose={closeDialog}
          onDeleted={async () => {
            await navigate({
              to: isWebhook ? "/settings/integrations/webhooks" : "/triggers",
            });
            queryClient.removeQueries({
              queryKey: orpc.triggers.get.key({
                input: { triggerId: trigger.id },
              }),
            });
            await queryClient.invalidateQueries({
              queryKey: orpc.triggers.key(),
            });
          }}
        />
      ) : null}
    </>
  );
}

function EditLink({ trigger }: { trigger: TriggerDto }) {
  const params = { triggerId: trigger.id };
  return trigger.webhook === null ? (
    <Link
      to="/triggers/$triggerId/edit"
      params={params}
      className={buttonVariants()}
    >
      <Trans>Edit</Trans>
    </Link>
  ) : (
    <Link
      to="/settings/integrations/webhooks/$triggerId/edit"
      params={params}
      className={buttonVariants()}
    >
      <Trans>Edit</Trans>
    </Link>
  );
}

function HeaderStatus({ trigger }: { trigger: TriggerDto }) {
  if (trigger.failing || trigger.paused || trigger.done)
    return <TriggerState trigger={trigger} />;
  return trigger.webhook?.signingState === "missing" ? (
    <StateIndicator state="attention">
      <Trans>Key missing</Trans>
    </StateIndicator>
  ) : null;
}

function Failure({
  trigger,
  onOpen,
}: {
  trigger: TriggerDto;
  onOpen: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start gap-x-3 gap-y-2 border-y py-3 text-sm"
    >
      <XIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-failed" />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="text-failed">
          {trigger.lastRunError?.split("\n")[0] ?? (
            <Trans>The last run failed.</Trans>
          )}
        </span>{" "}
        {trigger.lastRunAt === null ? null : (
          <span className="text-muted-foreground">
            <RelativeTime date={trigger.lastRunAt} />
          </span>
        )}
      </p>
      <Button
        variant="link"
        className="h-auto p-0 font-normal"
        onClick={onOpen}
      >
        <Trans>Go to failed run</Trans>
      </Button>
    </div>
  );
}

function ScheduleRow({ trigger }: { trigger: TriggerDto }) {
  const { i18n } = useLingui();
  const { schedule } = trigger;
  if (schedule === null) return null;
  const isOnce = schedule.type === "once";
  const notes: ReactNode[] = [];
  if (trigger.nextRunAt !== null && !trigger.paused && !trigger.done)
    notes.push(
      <Trans>
        Next run <RelativeTime date={trigger.nextRunAt} />
      </Trans>,
    );
  if (waitsForResume(trigger))
    notes.push(<Trans>Resume runs it again now.</Trans>);
  else if (trigger.done && trigger.owner === null)
    notes.push(<Trans>To run it again, set a new time in Edit.</Trans>);
  if (trigger.paused && !isOnce && trigger.lastRunAt !== null)
    notes.push(
      <Trans>
        Last ran <RelativeTime date={trigger.lastRunAt} />
      </Trans>,
    );
  return (
    <Row label={trigger.done ? <Trans>Ran</Trans> : <Trans>Runs</Trans>}>
      {describeSchedule(schedule, {
        locale: i18n.locale,
        timeZone: browserTimeZone(),
      })}
      {notes.map((note, index) => (
        <span key={index} className="block text-xs text-muted-foreground">
          {note}
        </span>
      ))}
    </Row>
  );
}
