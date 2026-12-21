import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon } from "lucide-react";

import { AgentNameById } from "@/components/agent/AgentName";
import { Fact, Facts } from "@/components/page/Facts";
import { Section } from "@/components/page/Section";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { browserTimeZone, describeSchedule } from "@/lib/triggerSchedule";

export function AgentTriggerView({
  trigger,
}: {
  trigger: TriggerDto & { owner: NonNullable<TriggerDto["owner"]> };
}) {
  const { t, i18n } = useLingui();
  const ownerName = <AgentNameById agentId={trigger.owner.agentId} />;
  const signingKey = trigger.webhook?.signingSecretKey ?? null;
  const keys = trigger.secretKeys.filter((key) => key !== signingKey);
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        <Trans>
          Belongs to the agent{" "}
          <Link
            to="/agents/$agentId"
            params={{ agentId: trigger.owner.agentId }}
            className="text-foreground underline-offset-4 hover:underline"
          >
            {ownerName}
          </Link>
          , which runs it with its own access. Only that agent can change it;
          you can pause or delete it.
        </Trans>
      </p>
      <Facts>
        {trigger.schedule === null ? null : (
          <Fact label={<Trans>Schedule</Trans>}>
            {describeSchedule(trigger.schedule, {
              locale: i18n.locale,
              timeZone: browserTimeZone(),
            })}
          </Fact>
        )}
        <Fact label={<Trans>Sends</Trans>}>
          {trigger.handler === null
            ? t`A fixed message`
            : t`The messages of a handler`}
        </Fact>
        {trigger.allowedHosts.length === 0 ? null : (
          <Fact label={<Trans>Allowed hosts</Trans>}>
            <span className="font-mono text-xs">
              {trigger.allowedHosts.join(", ")}
            </span>
          </Fact>
        )}
      </Facts>
      <Section title={trigger.handler === null ? t`Message` : t`Handler`}>
        <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
          {trigger.handler ?? trigger.message}
        </pre>
      </Section>
      {trigger.handler === null ? null : (
        <Section title={t`Secrets the handler can read`}>
          {keys.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>None.</Trans>
            </p>
          ) : (
            <ul className="space-y-1">
              {keys.map((key) => (
                <li
                  key={key}
                  className="flex flex-wrap items-baseline gap-x-2 text-sm"
                >
                  <span className="font-mono text-xs">{key}</span>
                  {trigger.unusableKeys.includes(key) ? (
                    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-attention">
                      <AlertTriangleIcon
                        aria-hidden
                        className="size-3.5 shrink-0"
                      />
                      <span className="min-w-0">
                        <Trans>
                          {ownerName} can no longer use it, so runs leave it out
                        </Trans>
                      </span>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            <Trans>
              {ownerName}&apos;s access is checked again before each run.
            </Trans>
          </p>
        </Section>
      )}
    </div>
  );
}
