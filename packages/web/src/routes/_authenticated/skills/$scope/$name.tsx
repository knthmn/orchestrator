import { msg } from "@lingui/core/macro";
import { isDefinedError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { type Crumb, routeCrumbs } from "@/components/page/Breadcrumbs";
import { orpc } from "@/lib/orpc";

import { SkillNotFound, SkillPage, SkillPageStatus } from "../-skill/SkillPage";

export const Route = createFileRoute("/_authenticated/skills/$scope/$name")({
  validateSearch: z.object({
    file: z.string().optional().catch(undefined),
    tab: z.literal("scopes").optional().catch(undefined),
  }),
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) =>
        orpc.skills.get.queryOptions({
          input: { scope: params["scope"] ?? "", name: params["name"] ?? "" },
        }),
      crumbs: ({ i18n, data, params }): Crumb[] => [
        {
          label: data?.scope.name,
          fallback: i18n._(msg`Scope`),
          linkOptions: { to: "/skills", search: { scope: params["scope"] } },
        },
        { label: data?.name, fallback: i18n._(msg`Skill`) },
      ],
    }),
  },
  component: SkillRoute,
});

function SkillRoute() {
  const { scope, name } = Route.useParams();
  const { file, tab } = Route.useSearch();
  const skill = useQuery(
    orpc.skills.get.queryOptions({ input: { scope, name } }),
  );
  if (
    skill.data === undefined &&
    isDefinedError(skill.error) &&
    skill.error.code === "SKILL_NOT_FOUND"
  ) {
    return <SkillNotFound />;
  }
  return skill.data === undefined ? (
    <SkillPageStatus
      failed={skill.isError}
      onRetry={() => {
        void skill.refetch();
      }}
      isRetrying={skill.isFetching}
    />
  ) : (
    <SkillPage key={skill.data.id} skill={skill.data} file={file} tab={tab} />
  );
}
