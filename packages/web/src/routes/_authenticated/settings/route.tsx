import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { Page } from "@/components/page/Page";

import { SettingsSections } from "./-settings/SettingsSections";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsLayout,
  staticData: {
    crumbs: staticCrumb(msg`Settings`, { to: "/settings/models" }),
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
