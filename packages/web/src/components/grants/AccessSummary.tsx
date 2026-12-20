import { Trans, useLingui } from "@lingui/react/macro";

import { ScopeDot } from "@/components/scope/ScopeDot";
import type { GrantRecipientRef } from "@/definitions/grant.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

const SHOWN_SCOPES = 1;

export function AccessSummary({
  agentLabel,
  grants,
  scopes,
}: {
  agentLabel: (id: string) => string;
  grants: { id: string; recipient: GrantRecipientRef }[];
  scopes: Pick<ScopeDto, "id" | "color">[];
}) {
  const { t } = useLingui();
  if (grants.length === 0)
    return (
      <span className="text-muted-foreground">
        <Trans>Nobody</Trans>
      </span>
    );
  const scopeGrants = grants
    .filter((grant) => grant.recipient.kind === "scope")
    .toSorted((a, b) => a.recipient.name.localeCompare(b.recipient.name));
  const agentGrants = grants.filter(
    (grant) => grant.recipient.kind === "agent",
  );
  const triggerGrants = grants.filter(
    (grant) => grant.recipient.kind === "trigger",
  );
  const shown = scopeGrants.slice(0, SHOWN_SCOPES);
  const hiddenScopes = scopeGrants.length - shown.length;
  const agents = agentGrants.length;
  const triggers = triggerGrants.length;
  const others = hiddenScopes + agents + triggers;
  const rest =
    hiddenScopes > 0 || (agents > 0 && triggers > 0)
      ? shown.length === 0
        ? t`${others} recipients`
        : t`+${others} more`
      : agents > 0
        ? agents === 1
          ? t`1 agent`
          : t`${agents} agents`
        : triggers === 0
          ? ""
          : triggers === 1
            ? t`1 trigger`
            : t`${triggers} triggers`;
  const everyone = [
    ...scopeGrants.map((grant) => grant.recipient.name),
    ...agentGrants.map((grant) => agentLabel(grant.recipient.id)),
    ...triggerGrants.map((grant) => grant.recipient.name),
  ].join(", ");
  return (
    <span className="flex min-w-0 items-center gap-3" title={everyone}>
      {shown.map((grant) => (
        <span
          key={grant.id}
          className="inline-flex min-w-0 shrink items-center gap-1.5"
        >
          <ScopeDot
            color={
              scopes.find((scope) => scope.id === grant.recipient.id)?.color
            }
          />
          <span className="truncate">{grant.recipient.name}</span>
        </span>
      ))}
      {rest === "" ? null : (
        <span className="shrink-0 whitespace-nowrap text-muted-foreground">
          {rest}
        </span>
      )}
    </span>
  );
}
