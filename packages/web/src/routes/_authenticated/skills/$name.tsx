import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { SkillPage, SkillPageStatus } from "./-skill/SkillPage";

export const Route = createFileRoute("/_authenticated/skills/$name")({
  component: SkillRoute,
  head: ({ params }) => {
    const name = params.name;
    return { meta: [{ title: getI18n()._(msg`Skill ${name}`) }] };
  },
});

function SkillRoute() {
  const { name } = Route.useParams();
  const skill = useQuery(orpc.skills.get.queryOptions({ input: { name } }));
  return skill.data === undefined ? (
    <SkillPageStatus failed={skill.isError} />
  ) : (
    <SkillPage key={skill.data.name} skill={skill.data} />
  );
}
