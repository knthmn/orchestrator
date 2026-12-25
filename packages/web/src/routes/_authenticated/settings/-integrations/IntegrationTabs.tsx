import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { orpc } from "@/lib/orpc";

import { oauthAppAttention } from "../-oauth/oauthAppAttention";
import { connectionAttention } from "./connectionAttention";
import { customWebhooks, webhookNeedsAttention } from "./webhookState";

export function IntegrationTabs() {
  const { t } = useLingui();
  const connections = useQuery(orpc.integrations.list.queryOptions());
  const apps = useQuery(orpc.oauth.apps.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const webhooks =
    triggers.data === undefined
      ? undefined
      : customWebhooks(triggers.data.triggers);
  const tabs = [
    {
      to: "/settings/integrations",
      label: t`Connections`,
      count: connections.data?.integrations.length,
      attention:
        connections.data?.integrations.some(
          (item) => connectionAttention(item).length > 0,
        ) ?? false,
    },
    {
      to: "/settings/integrations/oauth-apps",
      label: t`OAuth apps`,
      count: apps.data?.apps.length,
      attention:
        apps.data?.apps.some((app) => oauthAppAttention(app).length > 0) ??
        false,
    },
    {
      to: "/settings/integrations/webhooks",
      label: t`Webhooks`,
      count: webhooks?.length,
      attention: webhooks?.some(webhookNeedsAttention) ?? false,
    },
  ] as const;
  return (
    <nav aria-label={t`Integration sections`} className="overflow-x-auto">
      <ul className="flex w-max min-w-full gap-4 border-b pe-3 text-sm whitespace-nowrap sm:gap-6">
        {tabs.map(({ to, label, count, attention }) => (
          <li key={to} className="-mb-px flex">
            <Link
              to={to}
              activeOptions={{ exact: true, includeSearch: false }}
              className="relative inline-flex items-center gap-1 border-b-2 border-transparent px-0.5 pb-2 font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset aria-[current=page]:border-foreground aria-[current=page]:text-foreground sm:gap-1.5"
            >
              {label}{" "}
              <span className="min-w-[1ch] font-normal text-muted-foreground tabular-nums">
                {count}
              </span>{" "}
              {attention ? (
                <span className="absolute start-full ms-1 size-2 rounded-full bg-attention">
                  <span className="sr-only">{t`Needs attention`}</span>
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
