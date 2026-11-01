import * as z from "zod";

import {
  SkillCreateInput,
  SkillDto,
  SkillListDto,
  SkillRef,
  SkillSaveInput,
} from "@/definitions/skill.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const skillErrors = {
  SKILL_NOT_FOUND: { status: 404 },
  SKILL_EXISTS: { status: 409 },
  SKILL_TOO_LARGE: { status: 413 },
  INVALID_FILE_PATH: { status: 400 },
};

export const skillsRouter = {
  list: authenticatedProcedure
    .output(SkillListDto)
    .handler(async ({ context }) => ({
      skills: await context.cradle.skills.list(),
      unsaved: context.cradle.skills.unsaved(),
    })),
  get: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.skills.get(input.name), errors),
    ),
  create: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillCreateInput)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.skills.create(input, context.user.id),
        errors,
      ),
    ),
  save: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillSaveInput)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.skills.save(input, context.user.id),
        errors,
      ),
    ),
  delete: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.skills.delete(input.name), errors);
    }),
};
