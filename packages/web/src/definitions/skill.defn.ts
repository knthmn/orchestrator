import * as z from "zod";

import { ScopeColor, ScopeId } from "@/definitions/scope.defn";

export const SKILL_NAME_MAX_LENGTH = 64;
export const SKILL_DESCRIPTION_MAX_LENGTH = 1024;
export const SKILL_MAX_MIB = 1;
export const SKILL_MAX_BYTES = SKILL_MAX_MIB * 1024 * 1024;
export const SKILL_PATH_MAX_LENGTH = 1024;
export const SKILL_FILE = "SKILL.md";
export const SKILLS_GUEST_PATH = "/skills";
export const SKILL_MAX_ENTRIES = 1000;
export const UNSAVED_SKILLS_MAX = 100;

export const SkillName = z
  .string()
  .max(SKILL_NAME_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export type SkillName = z.infer<typeof SkillName>;

export const SkillFileEncoding = z.enum(["utf8", "base64"]);
export type SkillFileEncoding = z.infer<typeof SkillFileEncoding>;

export const SkillFile = z.object({
  encoding: SkillFileEncoding,
  content: z.string(),
});
export type SkillFile = z.infer<typeof SkillFile>;

export const SkillFiles = z.record(z.string(), SkillFile);
export type SkillFiles = z.infer<typeof SkillFiles>;

export const SkillAuthor = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agent"), id: z.string(), name: z.string() }),
  z.object({ type: z.literal("user"), id: z.string(), name: z.string() }),
]);
export type SkillAuthor = z.infer<typeof SkillAuthor>;

export const SkillProblem = z.enum([
  "SKILL_FILE_MISSING",
  "SKILL_FILE_NOT_TEXT",
  "NO_FRONT_MATTER",
  "INVALID_FRONT_MATTER",
  "NAME_MISMATCH",
  "DESCRIPTION_MISSING",
  "DESCRIPTION_TOO_LONG",
]);
export type SkillProblem = z.infer<typeof SkillProblem>;

export const UnsavedSkillProblem = z.enum([
  "INVALID_FOLDER_NAME",
  "TOO_LARGE",
  "TOO_MANY_FILES",
  "NOT_A_FOLDER",
  "INVALID_FILE_PATH",
  "NOT_SAVED",
  "NAME_TAKEN",
  "OLD_LAYOUT",
]);
export type UnsavedSkillProblem = z.infer<typeof UnsavedSkillProblem>;

export const SkillScope = z.object({
  id: ScopeId,
  slug: z.string(),
  name: z.string(),
  color: ScopeColor,
});
export type SkillScope = z.infer<typeof SkillScope>;

export const UnsavedSkillDto = z.object({
  scope: SkillScope.nullable(),
  name: z.string(),
  problem: UnsavedSkillProblem,
});
export type UnsavedSkillDto = z.infer<typeof UnsavedSkillDto>;

export const SkillEnablementDto = z.object({
  scope: SkillScope,
  enabledAt: z.date(),
  enabledBy: SkillAuthor.nullable(),
});
export type SkillEnablementDto = z.infer<typeof SkillEnablementDto>;

export const SkillSummaryDto = z.object({
  id: z.uuid(),
  scope: SkillScope,
  name: z.string(),
  description: z.string(),
  problems: z.array(SkillProblem),
  updatedAt: z.date(),
  updatedBy: SkillAuthor.nullable(),
  publishedAt: z.date().nullable(),
  usedBy: z.array(SkillEnablementDto),
});
export type SkillSummaryDto = z.infer<typeof SkillSummaryDto>;

export const SkillListDto = z.object({
  skills: z.array(SkillSummaryDto),
  unsaved: z.array(UnsavedSkillDto),
});
export type SkillListDto = z.infer<typeof SkillListDto>;

export const SkillDto = SkillSummaryDto.extend({
  files: z.array(
    z.object({
      path: z.string(),
      encoding: SkillFileEncoding,
      size: z.number(),
      text: z.string().nullable(),
    }),
  ),
});
export type SkillDto = z.infer<typeof SkillDto>;

export const SkillRef = z.object({ scope: z.string().min(1), name: SkillName });
export type SkillRef = z.infer<typeof SkillRef>;

export const SkillCreateInput = z.object({
  scopeId: ScopeId,
  name: SkillName,
  description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX_LENGTH),
});
export type SkillCreateInput = z.infer<typeof SkillCreateInput>;

export const SkillSaveInput = SkillRef.extend({
  textFiles: z.record(z.string().min(1).max(SKILL_PATH_MAX_LENGTH), z.string()),
});
export type SkillSaveInput = z.infer<typeof SkillSaveInput>;

export const SkillMoveInput = SkillRef.extend({ scopeId: ScopeId });
export type SkillMoveInput = z.infer<typeof SkillMoveInput>;

export const SkillEnableInput = SkillRef.extend({ scopeId: ScopeId });
export type SkillEnableInput = z.infer<typeof SkillEnableInput>;
