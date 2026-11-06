import { Trans } from "@lingui/react/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { Page, PageHeader } from "@/components/page/Page";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsLayout,
});

function SettingsLayout() {
  return (
    <Page>
      <PageHeader title={<Trans>Settings</Trans>} />
      <Outlet />
    </Page>
  );
}
