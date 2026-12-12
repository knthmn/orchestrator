import { Plural, Trans, useLingui } from "@lingui/react/macro";

import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";

import { secretRecipientRecords } from "./secretRecipientRecords";

export function SecretUsageSummary({
  secret,
  agents,
  triggers,
  scopes,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  triggers: TriggerDto[];
  scopes: ScopeDto[];
}) {
  const { t } = useLingui();
  const usedAgents = agents.filter((agent) =>
    secret.agentIds.includes(agent.id),
  );
  const usedTriggers = triggers.filter((trigger) =>
    secret.triggerNames.includes(trigger.name),
  );
  const key = secret.key;
  const count = (
    <>
      {usedAgents.length > 0 ? (
        <Plural value={usedAgents.length} one="# agent" other="# agents" />
      ) : null}
      {usedAgents.length > 0 && usedTriggers.length > 0 ? ", " : null}
      {usedTriggers.length > 0 ? (
        <Plural
          value={usedTriggers.length}
          one="# trigger"
          other="# triggers"
        />
      ) : null}
    </>
  );
  if (usedAgents.length === 0 && usedTriggers.length === 0)
    return (
      <p>
        <Trans>No agents or triggers</Trans>
      </p>
    );
  return (
    <RelatedRecordsSummary
      title={t`Usage of ${key}`}
      items={secretRecipientRecords(usedAgents, usedTriggers, scopes)}
      maxVisible={0}
      countLabel={count}
      summary={
        <>
          <Trans>Used by</Trans> {count}
        </>
      }
    />
  );
}
