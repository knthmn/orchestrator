import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  MenuIcon,
  KeyRoundIcon,
  BoxesIcon,
  PlugIcon,
  ShieldIcon,
  TagIcon,
  UserRoundIcon,
} from "lucide-react";
import { useState } from "react";

import { SkeletonRows } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { orpc } from "@/lib/orpc";

import { connectionAttention } from "../-integrations/connectionAttention";

export function SettingsSections() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const defaultPool = pools.data?.pools.find((pool) => pool.isDefault);
  const missingValues =
    secrets.data?.secrets.filter((secret) => secret.valueSetAt === null)
      .length ?? 0;
  const attention =
    integrations.data?.integrations.flatMap(connectionAttention) ?? [];
  const missingCredentials = attention.filter(
    (item) => item === "credential",
  ).length;
  const reconnects = attention.filter((item) => item === "reconnect").length;
  const navigation = (
    <nav aria-label={t`Settings sections`} className="min-w-0">
      <p className="mb-2 px-3 text-xs font-medium text-muted-foreground">
        <Trans>Settings</Trans>
      </p>
      <ul className="flex flex-col gap-1">
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/models"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <BoxesIcon aria-hidden className="size-4" />
              <Trans>Models</Trans>
            </span>
            {pools.isSuccess &&
            (defaultPool === undefined || !defaultPool.available) ? (
              <StateIndicator state="attention">
                {defaultPool === undefined ? (
                  <Trans>No default pool</Trans>
                ) : (
                  <Trans>Default pool unavailable</Trans>
                )}
              </StateIndicator>
            ) : null}
          </Link>
          {pools.isError ? (
            <NavError
              onRetry={() => {
                void pools.refetch();
              }}
              isPending={pools.isFetching}
              label={t`Pool status unavailable`}
            />
          ) : null}
        </li>
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/integrations"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <PlugIcon aria-hidden className="size-4" />
              <Trans>Integrations</Trans>
            </span>
            {missingCredentials > 0 ? (
              <StateIndicator state="attention">
                <Plural
                  value={missingCredentials}
                  one="# needs credential"
                  other="# need credentials"
                />
              </StateIndicator>
            ) : null}
            {reconnects > 0 ? (
              <StateIndicator state="attention">
                <Plural
                  value={reconnects}
                  one="# needs reconnect"
                  other="# need reconnect"
                />
              </StateIndicator>
            ) : null}
          </Link>
          {integrations.isError ? (
            <NavError
              onRetry={() => {
                void integrations.refetch();
              }}
              isPending={integrations.isFetching}
              label={t`Integration status unavailable`}
            />
          ) : null}
        </li>
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/secrets"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRoundIcon aria-hidden className="size-4" />
              <Trans>Secrets</Trans>
            </span>
            {missingValues > 0 ? (
              <StateIndicator state="attention">
                <Plural
                  value={missingValues}
                  one="# needs value"
                  other="# need values"
                />
              </StateIndicator>
            ) : null}
          </Link>
          {secrets.isError ? (
            <NavError
              onRetry={() => {
                void secrets.refetch();
              }}
              isPending={secrets.isFetching}
              label={t`Secret status unavailable`}
            />
          ) : null}
        </li>
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/people"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <UserRoundIcon aria-hidden className="size-4" />
              <Trans>People</Trans>
            </span>
          </Link>
        </li>
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/administration"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <ShieldIcon aria-hidden className="size-4" />
              <Trans>Administration</Trans>
            </span>
          </Link>
        </li>
        <li>
          <Link
            onClick={() => {
              setOpen(false);
            }}
            to="/settings/tags"
            activeProps={{ className: "bg-accent" }}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium hover:bg-subtle"
          >
            <span className="inline-flex items-center gap-2">
              <TagIcon aria-hidden className="size-4" />
              <Trans>Tags</Trans>
            </span>
          </Link>
        </li>
      </ul>
      {pools.isPending || secrets.isPending || integrations.isPending ? (
        <SkeletonRows rows={1} label={t`Loading settings status…`} />
      ) : null}
    </nav>
  );
  const needsAttention =
    missingValues > 0 ||
    missingCredentials > 0 ||
    reconnects > 0 ||
    (pools.isSuccess && (defaultPool === undefined || !defaultPool.available));
  const statusUnavailable =
    pools.isError || secrets.isError || integrations.isError;
  return (
    <>
      <div className="hidden xl:block">{navigation}</div>
      <div className="min-w-0 xl:hidden [&_[data-slot=badge]]:h-auto [&_[data-slot=badge]]:min-h-6 [&_[data-slot=badge]]:max-w-full [&_[data-slot=badge]]:whitespace-normal">
        <Sheet open={open} onOpenChange={setOpen}>
          <div className="flex flex-wrap items-center gap-3">
            <SheetTrigger
              render={<Button variant="outline" className="min-h-11" />}
            >
              <MenuIcon aria-hidden />
              <Trans>Settings sections</Trans>
            </SheetTrigger>
            {statusUnavailable || needsAttention ? (
              <StateIndicator state="attention">
                {statusUnavailable ? (
                  <Trans>Settings status unavailable</Trans>
                ) : (
                  <Trans>Settings need attention</Trans>
                )}
              </StateIndicator>
            ) : null}
          </div>
          <SheetContent side="left" className="overflow-y-auto">
            <SheetHeader>
              <SheetTitle>
                <Trans>Settings</Trans>
              </SheetTitle>
            </SheetHeader>
            <div className="px-2">{navigation}</div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}

function NavError({
  label,
  onRetry,
  isPending,
}: {
  label: string;
  onRetry: () => void;
  isPending: boolean;
}) {
  return (
    <div role="alert" className="px-3 pb-2 text-xs">
      <p>{label}</p>
      <Button size="sm" variant="ghost" isPending={isPending} onClick={onRetry}>
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}
