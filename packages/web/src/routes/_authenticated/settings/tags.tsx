import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { listSearchSchema } from "@/components/page/listSearch";
import { getI18n } from "@/lib/lingui";

import { TagsSettings } from "./-tags/TagsSettings";

export const Route = createFileRoute("/_authenticated/settings/tags")({
  component: TagsSettings,
  validateSearch: listSearchSchema(["tag", "count"]),
  staticData: { crumbs: staticCrumb(msg`Tags`) },
  head: () => ({ meta: [{ title: getI18n()._(msg`Tags`) }] }),
});
