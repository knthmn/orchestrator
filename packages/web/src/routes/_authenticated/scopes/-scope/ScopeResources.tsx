import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { AgentDto } from "@/definitions/agent.defn";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { MemoryCategory } from "@/definitions/memory.defn";
import {
  SCOPE_OWNED_OBJECTS_LIMIT,
  type ScopeContentsDto,
  type ScopeDto,
  type ScopeOwnedObjectsDto,
} from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";
import { useCategoryLabels } from "@/hooks/useCategoryLabels";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";
import { ancestorIds } from "@/lib/scopeTree";
import { browserTimeZone, describeSchedule } from "@/lib/triggerSchedule";

import { Badge, Group, linkClass, Row, Section } from "./parts";
import { layered, type Layered } from "./scopeDetails";

const GROUP_PREVIEW = 5;

function useDateTimeFormat() {
  const { i18n } = useLingui();
  return new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function ScopeResources({
  scope,
  scopes,
  agents,
  contents,
  contentsFailed,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  contents: ScopeContentsDto[] | undefined;
  contentsFailed: boolean;
}) {
  return (
    <>
      <SecretsSection scope={scope} scopes={scopes} />
      <SkillsSection scope={scope} scopes={scopes} />
      <div className="grid gap-4 lg:grid-cols-2">
        <MemorySection
          scope={scope}
          scopes={scopes}
          contents={contents}
          failed={contentsFailed}
        />
        <TriggersSection scope={scope} />
      </div>
      <IntegrationsSection scope={scope} scopes={scopes} agents={agents} />
    </>
  );
}

function Status({
  isPending,
  isError,
  children,
}: {
  isPending: boolean;
  isError: boolean;
  children: ReactNode;
}) {
  if (isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        <Trans>This section could not be loaded. Reload the page.</Trans>
      </p>
    );
  }
  if (isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        <Trans>Loading…</Trans>
      </p>
    );
  }
  return children;
}

function Preview<T>({
  items,
  itemKey,
  render,
}: {
  items: T[];
  itemKey: (item: T) => string;
  render: (item: T) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, GROUP_PREVIEW);
  const hidden = items.length - shown.length;
  return (
    <>
      {shown.map((item) => (
        <Fragment key={itemKey(item)}>{render(item)}</Fragment>
      ))}
      {hidden === 0 ? null : (
        <li className="px-1 py-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setExpanded(true);
            }}
          >
            <Trans>Show {hidden} more</Trans>
          </Button>
        </li>
      )}
    </>
  );
}

function LayeredGroups<T>({
  layers,
  empty,
  itemKey,
  render,
}: {
  layers: Layered<T>;
  empty: ReactNode;
  itemKey: (item: T) => string;
  render: (item: T) => ReactNode;
}) {
  if (layers.own.length === 0 && layers.inherited.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="space-y-3">
      <Group label={<Trans>This scope</Trans>}>
        {layers.own.length === 0 ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">
            <Trans>None of its own.</Trans>
          </li>
        ) : (
          <Preview
            items={layers.own}
            itemKey={itemKey}
            render={(item) => render(item)}
          />
        )}
      </Group>
      {layers.inherited.map(({ scope: from, items }) => {
        const fromName = from.name;
        return (
          <Group key={from.id} label={<Trans>From {fromName}</Trans>}>
            <Preview
              items={items}
              itemKey={itemKey}
              render={(item) => render(item)}
            />
          </Group>
        );
      })}
    </div>
  );
}

function OverrideBadges({
  overrides,
  overridden,
}: {
  overrides: ScopeDto | undefined;
  overridden: boolean;
}) {
  const overridesName = overrides?.name ?? "";
  return (
    <>
      {overrides === undefined ? null : (
        <Badge tone="warning">
          <Trans>Overrides {overridesName}</Trans>
        </Badge>
      )}
      {overridden ? (
        <Badge>
          <Trans>Overridden</Trans>
        </Badge>
      ) : null}
    </>
  );
}

function SecretsSection({
  scope,
  scopes,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
}) {
  const list = useQuery(orpc.secrets.list.queryOptions());
  const layers = layered<SecretDto>(
    scopes,
    scope.id,
    list.data?.secrets ?? [],
    (secret) => secret.scopeId,
    (secret) => secret.key,
  );
  return (
    <Section
      id="scope-secrets"
      title={<Trans>Secrets</Trans>}
      summary={<LayerSummary layers={layers} />}
      link={
        <Link
          to="/settings/secrets"
          search={{ scope: scope.slug }}
          className={linkClass}
        >
          <Trans>Open in Secrets</Trans>
        </Link>
      }
    >
      <Status isPending={list.isPending} isError={list.isError}>
        <LayeredGroups
          layers={layers}
          empty={
            <Trans>
              No secrets in this scope or above. Create one in Secrets.
            </Trans>
          }
          itemKey={(secret) => secret.id}
          render={(secret) => {
            const grants = secret.agentIds.length + secret.triggerNames.length;
            return (
              <Row
                detail={
                  secret.description === "" ? undefined : secret.description
                }
                end={
                  <>
                    {secret.valueSetAt === null ? (
                      <Badge tone="destructive">
                        <Trans>No value</Trans>
                      </Badge>
                    ) : (
                      <Badge tone="success">
                        <Trans>Value set</Trans>
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      <Plural value={grants} one="# grant" other="# grants" />
                    </span>
                  </>
                }
              >
                <code className="font-mono">{secret.key}</code>
                <OverrideBadges
                  overrides={layers.overrides(secret)}
                  overridden={layers.overridden(secret)}
                />
              </Row>
            );
          }}
        />
      </Status>
    </Section>
  );
}

function LayerSummary<T>({ layers }: { layers: Layered<T> }) {
  const own = layers.own.length;
  const inherited = layers.inherited.reduce(
    (sum, group) => sum + group.items.length,
    0,
  );
  return (
    <Trans>
      {own} own, {inherited} inherited
    </Trans>
  );
}

function SkillsSection({
  scope,
  scopes,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
}) {
  const list = useQuery(orpc.skills.list.queryOptions());
  const layers = layered<SkillSummaryDto>(
    scopes,
    scope.id,
    list.data?.skills ?? [],
    (skill) => skill.scope.id,
    (skill) => skill.name,
  );
  return (
    <Section
      id="scope-skills"
      title={<Trans>Skills</Trans>}
      summary={<LayerSummary layers={layers} />}
      link={
        <Link to="/skills" search={{ scope: scope.slug }} className={linkClass}>
          <Trans>Open in Skills</Trans>
        </Link>
      }
    >
      <Status isPending={list.isPending} isError={list.isError}>
        <LayeredGroups
          layers={layers}
          empty={
            <Trans>
              No skills in this scope or above. Create one in Skills.
            </Trans>
          }
          itemKey={(skill) => skill.id}
          render={(skill) => (
            <Row
              detail={skill.description === "" ? undefined : skill.description}
            >
              <Link
                to="/skills/$scope/$name"
                params={{ scope: skill.scope.slug, name: skill.name }}
                className="font-medium underline-offset-4 hover:underline"
              >
                {skill.name}
              </Link>
              <OverrideBadges
                overrides={layers.overrides(skill)}
                overridden={layers.overridden(skill)}
              />
            </Row>
          )}
        />
      </Status>
    </Section>
  );
}

const CATEGORIES: MemoryCategory[] = [
  "preference",
  "convention",
  "lesson",
  "fact",
];

function MemorySection({
  scope,
  scopes,
  contents,
  failed,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  contents: ScopeContentsDto[] | undefined;
  failed: boolean;
}) {
  const { categoryName } = useCategoryLabels();
  const byId = new Map(scopes.map((item) => [item.id, item]));
  const rows = ancestorIds(scopes, scope.id).flatMap((id) => {
    const owner = byId.get(id);
    const counts = contents?.find((item) => item.scopeId === id);
    return owner === undefined || counts === undefined
      ? []
      : [{ owner, counts: counts.memory }];
  });
  const total = rows.reduce(
    (sum, row) =>
      sum +
      CATEGORIES.reduce((inner, category) => inner + row.counts[category], 0),
    0,
  );
  return (
    <Section
      id="scope-memory"
      title={<Trans>Memory</Trans>}
      link={
        <Link to="/memory" search={{ scope: scope.slug }} className={linkClass}>
          <Trans>Open in Memory</Trans>
        </Link>
      }
    >
      <Status isPending={contents === undefined} isError={failed}>
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No memory entries in this scope or above. Agents add them as they
              learn, or add one in Memory.
            </Trans>
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">
                <Trans>Memory entries per scope and category</Trans>
              </caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 text-left font-medium">
                    <Trans>Scope</Trans>
                  </th>
                  {CATEGORIES.map((category) => (
                    <th
                      key={category}
                      scope="col"
                      className="px-1 py-1 text-right font-medium"
                    >
                      {categoryName(category)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(({ owner, counts }) => (
                  <tr key={owner.id}>
                    <th
                      scope="row"
                      className="py-1.5 text-left font-normal break-words"
                    >
                      {owner.id === scope.id ? (
                        <Trans>This scope</Trans>
                      ) : (
                        <Link
                          to="/memory"
                          search={{ scope: owner.slug }}
                          className="text-muted-foreground underline-offset-4 hover:underline"
                        >
                          {owner.name}
                        </Link>
                      )}
                    </th>
                    {CATEGORIES.map((category) => (
                      <td
                        key={category}
                        className="px-1 text-right tabular-nums"
                      >
                        {counts[category]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Status>
    </Section>
  );
}

function TriggersSection({ scope }: { scope: ScopeDto }) {
  const { t, i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const format = useDateTimeFormat();
  const list = useQuery(orpc.triggers.list.queryOptions());
  const triggers = (list.data?.triggers ?? []).filter(
    (trigger) => trigger.scopeId === scope.id,
  );
  const count = triggers.length;
  return (
    <Section
      id="scope-triggers"
      title={<Trans>Triggers</Trans>}
      summary={list.isSuccess ? String(count) : undefined}
      link={
        <Link
          to="/triggers"
          search={{ scope: scope.slug }}
          className={linkClass}
        >
          <Trans>Open in Triggers</Trans>
        </Link>
      }
    >
      <Status isPending={list.isPending} isError={list.isError}>
        {count === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No triggers in this scope. Triggers are not inherited. Create one
              in Triggers.
            </Trans>
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            <Preview
              items={triggers}
              itemKey={(trigger) => trigger.id}
              render={(trigger) => {
                const rule =
                  trigger.schedule === null
                    ? t`Webhook`
                    : describeSchedule(trigger.schedule, {
                        locale: i18n.locale,
                        timeZone: browserTimeZone(),
                      });
                const targets = trigger.targets
                  .map((target) => target.name)
                  .join(", ");
                const last = statusLabel(trigger.lastRunStatus);
                const lastAt =
                  trigger.lastRunAt === null
                    ? undefined
                    : format.format(trigger.lastRunAt);
                return (
                  <Row
                    detail={
                      <>
                        {targets === "" ? (
                          <Trans>{rule}, wakes nobody</Trans>
                        ) : (
                          <Trans>
                            {rule}, wakes {targets}
                          </Trans>
                        )}
                        {lastAt === undefined ? null : (
                          <>
                            {" · "}
                            <Trans>
                              Last run {lastAt}, {last}
                            </Trans>
                          </>
                        )}
                      </>
                    }
                    end={
                      trigger.paused ? (
                        <Badge>
                          <Trans>Paused</Trans>
                        </Badge>
                      ) : trigger.failing ? (
                        <Badge tone="destructive">
                          <Trans>Failing</Trans>
                        </Badge>
                      ) : undefined
                    }
                  >
                    <Link
                      to="/triggers/$triggerId"
                      params={{ triggerId: trigger.id }}
                      className="font-mono font-medium underline-offset-4 hover:underline"
                    >
                      {trigger.name}
                    </Link>
                  </Row>
                );
              }}
            />
          </ul>
        )}
      </Status>
    </Section>
  );
}

function IntegrationsSection({
  scope,
  scopes,
  agents,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
}) {
  const list = useQuery(orpc.integrations.list.queryOptions());
  const owned = useQuery(
    orpc.scopes.ownedObjects.queryOptions({ input: { scopeId: scope.id } }),
  );
  const chain = ancestorIds(scopes, scope.id);
  const used = new Map<string, IntegrationDto>();
  for (const integration of (list.data?.integrations ?? [])
    .filter((item) => item.agent === null && chain.includes(item.scopeId))
    .toSorted((a, b) => chain.indexOf(a.scopeId) - chain.indexOf(b.scopeId))) {
    if (!used.has(integration.kind)) used.set(integration.kind, integration);
  }
  const integrations = [...used.values()].toSorted((a, b) =>
    a.kindName.localeCompare(b.kindName),
  );
  const scopeNames = new Map(scopes.map((item) => [item.id, item.name]));
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));

  return (
    <Section
      id="scope-integrations"
      title={<Trans>Integrations</Trans>}
      link={
        <Link
          to="/settings/integrations"
          search={{ scope: scope.slug }}
          className={linkClass}
        >
          <Trans>Open in Integrations</Trans>
        </Link>
      }
    >
      <Status isPending={list.isPending} isError={list.isError}>
        {integrations.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No integration serves this scope. Create one in Integrations.
            </Trans>
          </p>
        ) : (
          <div className="space-y-4">
            {integrations.map((integration) => (
              <IntegrationBlock
                key={integration.id}
                integration={integration}
                scope={scope}
                scopeNames={scopeNames}
                agentsById={agentsById}
                owned={owned}
              />
            ))}
          </div>
        )}
      </Status>
    </Section>
  );
}

function IntegrationBlock({
  integration,
  scope,
  scopeNames,
  agentsById,
  owned,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  scopeNames: ReadonlyMap<string, string>;
  agentsById: ReadonlyMap<string, AgentDto>;
  owned: {
    data: ScopeOwnedObjectsDto | undefined;
    isPending: boolean;
    isError: boolean;
    isSuccess: boolean;
  };
}) {
  const format = useDateTimeFormat();
  const fromName = scopeNames.get(integration.scopeId) ?? "";
  const credential = integration.credential?.key ?? "";
  const credentialScope =
    scopeNames.get(integration.credential?.scopeId ?? "") ?? "";
  const kindName = integration.kindName;
  const objects = (owned.data?.objects ?? []).filter(
    (object) => object.integrationId === integration.id,
  );
  const total =
    owned.data?.totals.find((item) => item.integrationId === integration.id)
      ?.total ?? 0;
  const limit = SCOPE_OWNED_OBJECTS_LIMIT;

  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-md border">
        <Row
          detail={
            integration.credential === null ? (
              <Trans>No credential</Trans>
            ) : (
              <Trans>
                Credential {credential} from {credentialScope}
              </Trans>
            )
          }
        >
          <span className="font-medium">{kindName}</span>
          {integration.scopeId === scope.id ? (
            <Badge tone="primary">
              <Trans>Own</Trans>
            </Badge>
          ) : (
            <Badge>
              <Trans>From {fromName}</Trans>
            </Badge>
          )}
        </Row>
      </ul>
      <div className="space-y-1 ps-4">
        <h4 className="text-xs font-medium text-muted-foreground uppercase">
          {owned.isSuccess ? (
            <Trans>
              {kindName} objects owned by agents of this scope ({total})
            </Trans>
          ) : (
            <Trans>{kindName} objects owned by agents of this scope</Trans>
          )}
        </h4>
        <Status isPending={owned.isPending} isError={owned.isError}>
          {objects.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                None. An agent owns what it creates through the integration, or
                claims.
              </Trans>
            </p>
          ) : (
            <>
              <ul className="divide-y rounded-md border">
                <Preview
                  items={objects}
                  itemKey={(object) => object.objectRef}
                  render={(object) => {
                    const owner = agentsById.get(object.agentId);
                    return (
                      <Row
                        end={
                          <span className="text-xs text-muted-foreground">
                            {owner === undefined ? null : (
                              <Link
                                to="/agents/$agentId"
                                params={{ agentId: owner.id }}
                                className="underline-offset-4 hover:underline"
                              >
                                {owner.name}
                              </Link>
                            )}
                            {" · "}
                            <time dateTime={object.ownedAt.toISOString()}>
                              {format.format(object.ownedAt)}
                            </time>
                          </span>
                        }
                      >
                        <code className="font-mono text-xs break-all">
                          {object.objectRef}
                        </code>
                      </Row>
                    );
                  }}
                />
              </ul>
              {total > limit ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>
                    Only the newest {limit} of {total} show.
                  </Trans>
                </p>
              ) : null}
            </>
          )}
        </Status>
      </div>
    </div>
  );
}
