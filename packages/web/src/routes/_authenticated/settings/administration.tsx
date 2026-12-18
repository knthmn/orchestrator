import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";

import { AdministrationSettings } from "./-administration/AdministrationSettings";

export const Route = createFileRoute("/_authenticated/settings/administration")(
  {
    component: AdministrationSettings,
    staticData: { crumbs: staticCrumb(msg`Administration`) },
  },
);
