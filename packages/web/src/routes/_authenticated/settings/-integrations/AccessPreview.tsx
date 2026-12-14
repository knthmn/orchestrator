import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import {
  RelatedRecordsList,
  type RelatedRecord,
} from "@/components/page/RelatedRecordsSummary";
import type {
  IntegrationDto,
  IntegrationAccessPreview as Preview,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { scopeTree } from "@/lib/scopeTree";

import { commandGrantSources } from "./commandGrantSources";

function PreviewRows({
  title,
  items,
}: {
  title: string;
  items: RelatedRecord[];
}) {
  return (
    <section className="space-y-2">
      <h3 className="font-medium">{title}</h3>
      {items.length > 10 ? (
        <RelatedRecordsList title={title} items={items} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No changes.</Trans>
        </p>
      ) : (
        <ul className="divide-y border-y">
          {items.map((item) => (
            <li key={item.id} className="py-2 text-sm">
              {item.link === undefined ? (
                <span className="font-medium">{item.label}</span>
              ) : (
                <Link {...item.link} className="font-medium hover:underline">
                  {item.label}
                </Link>
              )}
              <p className="text-xs text-muted-foreground">
                {item.description}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AccessPreview({
  data,
  scopes,
  grants,
  native,
  draftName,
}: {
  data: Preview;
  scopes: ScopeDto[];
  grants: IntegrationDto["commandGrants"];
  native: boolean;
  draftName?: string;
}) {
  const { t } = useLingui();
  const tree = scopeTree(scopes);
  const sources = commandGrantSources(tree, grants);
  const descriptions = new Map<string, string[]>();
  const add = (ids: string[], label: string) => {
    for (const id of ids)
      descriptions.set(id, [...(descriptions.get(id) ?? []), label]);
  };
  add(data.gainedScopeIds, t`Gains native tools from this connection.`);
  add(data.lostScopeIds, t`Loses native tools from this connection.`);
  add(data.commandGainedScopeIds, t`Gains command access.`);
  add(data.commandLostScopeIds, t`Loses command access from this connection.`);
  for (const id of data.commandRetainedScopeIds) {
    const names = (sources.get(id) ?? []).map((s) => s.name).join(", ");
    add(
      [id],
      names
        ? t`Keeps command access through ${names}.`
        : t`Keeps command access.`,
    );
  }
  add(data.shadowedScopeIds, t`A nearer connection overrides this one.`);
  add(data.blockedScopeIds, t`Blocked by a nearer local-only connection.`);
  const displacedAgents = new Map<string, string>();
  for (const row of data.displacedAccess) {
    const oldName = row.previous.name;
    const old = row.previous.command
      ? t`Previously used ${oldName} with command access.`
      : t`Previously used ${oldName} without command access.`;
    const newName = draftName?.trim() || t`the new connection`;
    const next =
      row.replacement === null
        ? t`No replacement connection. Native tools and commands will be unavailable.`
        : row.replacement.command
          ? t`Switches to ${newName} with command access.`
          : t`Switches to ${newName} without command access.`;
    const label = `${old} ${next}`;
    if (row.agentId === null) add([row.scopeId], label);
    else displacedAgents.set(row.agentId, label);
  }
  const scopeNames = new Map(scopes.map((scope) => [scope.id, scope.name]));
  const items: RelatedRecord[] = tree.flatMap(({ scope }) => {
    const lines = descriptions.get(scope.id);
    return lines
      ? [
          {
            id: scope.id,
            label: scope.name,
            description: lines.join(" "),
            link: { to: "/scopes/$scope", params: { scope: scope.slug } },
          },
        ]
      : [];
  });
  for (const [id, lines] of descriptions) {
    if (!scopeNames.has(id))
      items.push({ id, label: id, description: lines.join(" ") });
  }
  const agents: RelatedRecord[] = data.agents.map((agent) => {
    const scope = scopeNames.get(agent.scopeId) ?? agent.scopeId;
    const nativeChange =
      agent.nativeBefore === agent.nativeAfter
        ? agent.nativeAfter
          ? t`Keeps native tools.`
          : t`Does not use this connection.`
        : agent.nativeAfter
          ? t`Gains native tools.`
          : t`Loses native tools from this connection.`;
    const commandChange =
      agent.commandBefore === agent.commandAfter
        ? agent.commandAfter
          ? t`Keeps command access.`
          : t`No command access from this connection.`
        : agent.commandAfter
          ? t`Gains command access.`
          : t`Loses command access from this connection.`;
    return {
      id: agent.id,
      label: agent.name,
      description: `${scope}: ${displacedAgents.get(agent.id) ?? `${nativeChange} ${commandChange}`}`,
      link: { to: "/agents/$agentId", params: { agentId: agent.id } },
    };
  });
  return (
    <>
      <PreviewRows
        title={
          native ? t`Affected scopes` : t`Command access after this change`
        }
        items={items}
      />
      {agents.length > 0 && (
        <PreviewRows title={t`Affected agents`} items={agents} />
      )}
    </>
  );
}
