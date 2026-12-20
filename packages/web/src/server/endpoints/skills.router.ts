import * as z from "zod";

import {
  SkillCreateInput,
  SkillDto,
  SkillEnableInput,
  SkillListDto,
  SkillMoveInput,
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
  SCOPE_NOT_FOUND: { status: 404 },
  SKILL_NOT_PUBLISHED: { status: 409 },
  SKILL_OWN_SCOPE: { status: 409 },
  SKILL_FORBIDDEN: { status: 403 },
  SKILL_FOLDER_TAKEN: { status: 409 },
  SKILL_NAME_TAKEN: {
    status: 409,
    data: z.object({ scope: z.string(), name: z.string() }),
  },
};

export const skillsRouter = {
  list: authenticatedProcedure
    .output(SkillListDto)
    .handler(async ({ context }) => ({
      skills: await context.cradle.skills.list(),
      unsaved: await context.cradle.skills.unsaved(),
    })),
  get: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.skills.get(input), errors),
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
        await context.cradle.skills.save(input, {
          userId: context.user.id,
        }),
        errors,
      ),
    ),
  move: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillMoveInput)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.skills.move(input, input.scopeId, {
          userId: context.user.id,
        }),
        errors,
      ),
    ),
  delete: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.skills.delete(input, { userId: context.user.id }),
        errors,
      );
    }),
  publish: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.skills.publish(input, {
          userId: context.user.id,
        }),
        errors,
      ),
    ),
  unpublish: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillRef)
    .output(SkillDto)
    .handler(
      async ({ context, input, errors }) =>
        unwrapOrThrowORPC(
          await context.cradle.skills.unpublish(input, {
            userId: context.user.id,
          }),
          errors,
        ).skill,
    ),
  enable: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillEnableInput)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) => {
      const skill = unwrapOrThrowORPC(
        await context.cradle.skills.get(input),
        errors,
      );
      unwrapOrThrowORPC(
        await context.cradle.skills.enable(skill.id, input.scopeId, {
          userId: context.user.id,
        }),
        errors,
      );
      return unwrapOrThrowORPC(await context.cradle.skills.get(input), errors);
    }),
  disable: authenticatedProcedure
    .errors(skillErrors)
    .input(SkillEnableInput)
    .output(SkillDto)
    .handler(async ({ context, input, errors }) => {
      const skill = unwrapOrThrowORPC(
        await context.cradle.skills.get(input),
        errors,
      );
      unwrapOrThrowORPC(
        await context.cradle.skills.disable(skill.id, input.scopeId, {
          userId: context.user.id,
        }),
        errors,
      );
      return unwrapOrThrowORPC(await context.cradle.skills.get(input), errors);
    }),
};
