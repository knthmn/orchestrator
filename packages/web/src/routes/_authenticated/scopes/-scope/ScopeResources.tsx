import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  KeyRoundIcon,
  BookOpenIcon,
  ClockIcon,
  PlugIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ResourceList, ResourceRow } from "@/components/page/ResourceRow";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function ScopeResources({
  scope,
  agents,
}: {
  scope: ScopeDto;
  agents: AgentDto[];
}) {
  const { t } = useLingui();
  const [showObjects, setShowObjects] = useState(false);
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const skills = useQuery(orpc.skills.list.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const owned = useQuery(
    orpc.scopes.ownedObjects.queryOptions({ input: { scopeId: scope.id } }),
  );
  const ownSecrets =
    secrets.data?.secrets.filter((item) =>
      item.grants.some(
        (grant) =>
          grant.recipient.kind === "scope" && grant.recipient.id === scope.id,
      ),
    ) ?? [];
  const ownSkillCount =
    skills.data?.skills.filter((item) => item.scope.id === scope.id).length ??
    0;
  const missingValues = ownSecrets.filter(
    (item) => item.valueSetAt === null,
  ).length;
  const ownTriggers =
    triggers.data?.triggers.filter((item) => item.scopeId === scope.id) ?? [];
  const triggerCount = ownTriggers.length;
  const paused = ownTriggers.filter((item) => item.paused).length;
  const failing = ownTriggers.filter((item) => item.failing).length;
  const used = (integrations.data?.integrations ?? [])
    .filter((item) =>
      item.grants.some(
        (grant) =>
          grant.recipient.kind === "scope" && grant.recipient.id === scope.id,
      ),
    )
    .toSorted((a, b) => a.kindName.localeCompare(b.kindName));
  const missingCredentials = used.filter(
    (item) =>
      item.account === null &&
      (item.credential === null || !item.credential.valueSet),
  ).length;
  const serviceCounts = new Map<string, { label: string; count: number }>();
  for (const item of used) {
    const [key, label] =
      item.account === null
        ? [`kind:${item.kind}`, item.kindName]
        : item.account.provider === "google"
          ? ["oauth:google", t`Google account`]
          : [`oauth-app:${item.account.appId}`, item.account.appName];
    const entry = serviceCounts.get(key) ?? { label, count: 0 };
    entry.count += 1;
    serviceCounts.set(key, entry);
  }
  const integrationNames = [...serviceCounts.values()]
    .map(({ label, count }) =>
      count === 1 ? label : `${label} (${String(count)})`,
    )
    .join(", ");
  const queries = [secrets, skills, triggers, integrations];
  const failed = queries.filter((query) => query.isError);
  const isPending = queries.some((query) => query.isPending);
  const ownSecretCount = ownSecrets.length;
  const status = (query: { isError: boolean }, summary: ReactNode) =>
    query.isError ? t`Unavailable` : summary;
  const agentObjects = owned.data?.objects ?? [];
  const totalObjects =
    owned.data?.totals.reduce((sum, item) => sum + item.total, 0) ?? 0;

  const objectRows = agentObjects
    .map((object) => {
      const agent = agents.find((item) => item.id === object.agentId);
      return {
        key: `${object.integrationId}-${object.objectRef}`,
        kind: object.kind,
        objectRef: object.objectRef,
        date: object.ownedAt,
        owner:
          agent === undefined ? (
            <Trans>Unknown agent</Trans>
          ) : (
            <Link
              to="/agents/$agentId"
              params={{ agentId: agent.id }}
              className="hover:underline"
            >
              {agent.name}
            </Link>
          ),
      };
    })
    .toSorted(
      (a, b) =>
        b.date.getTime() - a.date.getTime() || a.key.localeCompare(b.key),
    );
  const hiddenObjects = Math.max(0, objectRows.length - 5);

  return (
    <>
      <Section title={<Trans>Resources</Trans>}>
        {failed.length === 0 ? null : (
          <ErrorState
            message={
              <Trans>Some resource summaries could not be loaded.</Trans>
            }
            onRetry={() => {
              void Promise.all(failed.map((query) => query.refetch()));
            }}
            isRetrying={failed.some((query) => query.isFetching)}
          />
        )}
        {isPending ? (
          <SkeletonRows label={t`Loading resources`} rows={4} />
        ) : (
          <ResourceList>
            <ResourceRow
              summaryClassName="overflow-visible whitespace-normal"
              icon={KeyRoundIcon}
              label={<Trans>Secrets</Trans>}
              link={{ to: "/settings/secrets", search: { scope: scope.slug } }}
              summary={status(
                secrets,
                <>
                  <Plural
                    value={ownSecretCount}
                    one="# secret"
                    other="# secrets"
                  />
                  {missingValues > 0 ? (
                    <Attention>
                      <Plural
                        value={missingValues}
                        one="# missing value"
                        other="# missing values"
                      />
                    </Attention>
                  ) : null}
                </>,
              )}
            />
            <ResourceRow
              summaryClassName="overflow-visible whitespace-normal"
              icon={BookOpenIcon}
              label={<Trans>Skills</Trans>}
              link={{ to: "/skills", search: { scope: scope.slug } }}
              summary={status(
                skills,
                <Plural value={ownSkillCount} one="# skill" other="# skills" />,
              )}
            />
            <ResourceRow
              summaryClassName="overflow-visible whitespace-normal"
              icon={ClockIcon}
              label={<Trans>Triggers</Trans>}
              link={{ to: "/triggers", search: { scope: scope.slug } }}
              summary={status(
                triggers,
                <>
                  <Trans>
                    {triggerCount} triggers, {paused} paused
                  </Trans>
                  {failing > 0 ? (
                    <span className="ms-2 text-failed">
                      <Trans>{failing} failing</Trans>
                    </span>
                  ) : null}
                </>,
              )}
            />
            <ResourceRow
              summaryClassName="overflow-visible whitespace-normal"
              icon={PlugIcon}
              label={<Trans>Integrations</Trans>}
              link={{
                to: "/settings/integrations",
                search: { scope: scope.slug },
              }}
              summary={status(
                integrations,
                <>
                  {integrationNames === "" ? (
                    <Trans>None</Trans>
                  ) : (
                    integrationNames
                  )}
                  {missingCredentials > 0 ? (
                    <Attention>
                      <Plural
                        value={missingCredentials}
                        one="# missing credential"
                        other="# missing credentials"
                      />
                    </Attention>
                  ) : null}
                </>,
              )}
            />
          </ResourceList>
        )}
      </Section>
      <Section title={<Trans>Linked objects</Trans>} count={totalObjects}>
        {owned.isError || integrations.isError ? (
          <ErrorState
            message={<Trans>Linked objects could not be loaded.</Trans>}
            onRetry={() => {
              void owned.refetch();
              void integrations.refetch();
            }}
            isRetrying={owned.isFetching || integrations.isFetching}
          />
        ) : owned.isPending || integrations.isPending ? (
          <SkeletonRows label={t`Loading linked objects`} />
        ) : totalObjects === 0 ? (
          <EmptyState
            title={<Trans>No linked objects.</Trans>}
            description={
              <Trans>
                Objects owned by the agents of this scope appear here.
              </Trans>
            }
          />
        ) : (
          <ul className="divide-y border-y">
            {(showObjects ? objectRows : objectRows.slice(0, 5)).map(
              (object) => (
                <ObjectRow
                  key={object.key}
                  kind={object.kind}
                  objectRef={object.objectRef}
                  date={object.date}
                  owner={object.owner}
                />
              ),
            )}
          </ul>
        )}
        {hiddenObjects > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setShowObjects((value) => !value);
            }}
          >
            {showObjects ? (
              <Trans>Show fewer objects</Trans>
            ) : (
              <Trans>Show {hiddenObjects} more objects</Trans>
            )}
          </Button>
        ) : null}
        {totalObjects > agentObjects.length ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <Trans>Only the newest objects per integration are shown.</Trans>
          </p>
        ) : null}
      </Section>
    </>
  );
}

function Attention({ children }: { children: ReactNode }) {
  return (
    <span className="ms-2 inline-flex items-center gap-1 text-attention">
      <AlertTriangleIcon aria-hidden className="size-3" />
      {children}
    </span>
  );
}

function ObjectRow({
  kind,
  objectRef,
  date,
  owner,
}: {
  kind: string;
  objectRef: string;
  date: Date;
  owner: ReactNode;
}) {
  const href = objectUrl(kind, objectRef);
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-mono text-xs break-all">
          {href === undefined ? (
            objectRef
          ) : (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="hover:underline"
            >
              {objectRef}
            </a>
          )}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{owner}</p>
      </div>
      <RelativeTime date={date} className="text-xs text-muted-foreground" />
    </li>
  );
}

function objectUrl(kind: string, ref: string): string | undefined {
  if (kind === "github" && /^[\w.-]+\/[\w.-]+(?:#\d+)?$/.test(ref))
    return `https://github.com/${ref.replace(/#(\d+)$/, "/issues/$1")}`;
  if (kind === "gitlab" && /^\d+$/.test(ref))
    return `https://gitlab.com/projects/${ref}`;
  if (kind === "notion" && /^(?:page:|database:)?[a-f\d-]{32,36}$/i.test(ref))
    return `https://www.notion.so/${ref.replace(/^(page:|database:)/, "").replaceAll("-", "")}`;
  return undefined;
}
