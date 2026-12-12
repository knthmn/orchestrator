import { Trans } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import { Page } from "@/components/page/Page";

import { SettingsSections } from "./-settings/SettingsSections";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsLayout,
  staticData: {
    Breadcrumb: ({ render }: BreadcrumbRendererProps) =>
      render({
        label: <Trans>Settings</Trans>,
        linkOptions: { to: "/settings/models" },
      }),
  },
});

function SettingsLayout() {
  return (
    <Page className="max-w-6xl">
      <div className="grid gap-6 xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-8">
        <SettingsSections />
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </Page>
  );
}
