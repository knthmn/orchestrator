import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { SkillPage, SkillPageStatus } from "../-skill/SkillPage";

export const Route = createFileRoute("/_authenticated/skills/$scope/$name")({
  component: SkillRoute,
  head: ({ params }) => {
    const name = params.name;
    return { meta: [{ title: getI18n()._(msg`Skill ${name}`) }] };
  },
});

function SkillRoute() {
  const { scope, name } = Route.useParams();
  const skill = useQuery(
    orpc.skills.get.queryOptions({ input: { scope, name } }),
  );
  return skill.data === undefined ? (
    <SkillPageStatus
      failed={skill.isError}
      onRetry={() => {
        void skill.refetch();
      }}
      isRetrying={skill.isFetching}
    />
  ) : (
    <SkillPage key={skill.data.id} skill={skill.data} />
  );
}
