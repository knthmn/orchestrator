import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { RelatedRecordsList } from "@/components/page/RelatedRecordsSummary";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DialogHeader,
  DialogClose,
} from "@/components/ui/dialog";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";

import { secretRecipientRecords } from "./secretRecipientRecords";

interface UsageProps {
  secret: SecretDto;
  agents: AgentDto[];
  triggers: TriggerDto[];
  scopes: ScopeDto[];
}
export function SecretUsageSummary(props: UsageProps) {
  const [open, setOpen] = useState(false);
  const { secret } = props;
  const agentsCount = secret.agentIds.length;
  const triggersCount = secret.triggerNames.length;
  const count = (
    <>
      {agentsCount > 0 ? (
        <Plural value={agentsCount} one="# agent" other="# agents" />
      ) : null}
      {agentsCount > 0 && triggersCount > 0 ? ", " : null}
      {triggersCount > 0 ? (
        <Plural value={triggersCount} one="# trigger" other="# triggers" />
      ) : null}
    </>
  );
  if (agentsCount === 0 && triggersCount === 0)
    return (
      <p>
        <Trans>No agents or triggers</Trans>
      </p>
    );
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-auto max-w-full px-0 text-start whitespace-normal pointer-coarse:min-h-11"
        onClick={() => {
          setOpen(true);
        }}
      >
        <span>
          <span className="sr-only">
            <Trans>Used by</Trans>{" "}
          </span>
          {count}
        </span>
      </Button>
      {open ? (
        <SecretUsageDialog
          {...props}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
export function SecretUsageDialog({
  secret,
  agents,
  triggers,
  scopes,
  onClose,
}: UsageProps & { onClose: () => void }) {
  const { t } = useLingui();
  const key = secret.key;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`Usage of ${key}`}</DialogTitle>
        </DialogHeader>
        <ScopeLink
          scope={scopes.find((scope) => scope.id === secret.scopeId)}
        />
        {secret.valueSetAt === null ? null : (
          <p>
            <Trans>
              Value set <RelativeTime date={secret.valueSetAt} />
            </Trans>
          </p>
        )}
        <RelatedRecordsList
          title={t`Recipients`}
          items={secretRecipientRecords(
            agents.filter((agent) => secret.agentIds.includes(agent.id)),
            triggers.filter((trigger) =>
              secret.triggerNames.includes(trigger.name),
            ),
            scopes,
          )}
        />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            <Trans>Close</Trans>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
