import {
  defineExtension,
  type Extension,
  section,
} from "@earendil-works/pi-durable";

import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE,
  SKILLS_GUEST_PATH,
  SKILL_MAX_ENTRIES,
  SKILL_MAX_MIB,
  SKILL_NAME_MAX_LENGTH,
  type SkillProblem,
  type UnsavedSkillDto,
  type UnsavedSkillProblem,
} from "@/definitions/skill.defn";
import type { Cradle } from "@/server/cradle";
import type { VisibleSkill } from "@/server/services/SkillService";

import { sessionAgent } from "./sessionAgent";

type Deps = Pick<Cradle, "agents" | "scopes" | "skills">;

const UNSAVED_SHOWN = 20;

const PROBLEM_TEXT: Record<SkillProblem, string> = {
  SKILL_FILE_MISSING: `${SKILL_FILE} is missing`,
  SKILL_FILE_NOT_TEXT: `${SKILL_FILE} is not text`,
  NO_FRONT_MATTER: `${SKILL_FILE} has no front matter`,
  INVALID_FRONT_MATTER: "the front matter is not valid YAML",
  NAME_MISMATCH: "the name does not match the folder",
  DESCRIPTION_MISSING: "the description is missing",
  DESCRIPTION_TOO_LONG: `the description is longer than ${String(SKILL_DESCRIPTION_MAX_LENGTH)} characters`,
};

const UNSAVED_TEXT: Record<UnsavedSkillProblem, string> = {
  INVALID_FOLDER_NAME: `a skill folder name has only lowercase letters, digits and single hyphens, at most ${String(SKILL_NAME_MAX_LENGTH)} characters`,
  TOO_LARGE: `the folder is larger than ${String(SKILL_MAX_MIB)} MiB`,
  TOO_MANY_FILES: `the folder has more than ${String(SKILL_MAX_ENTRIES)} files and folders`,
  NOT_A_FOLDER: `only folders are kept in ${SKILLS_GUEST_PATH}; this file is removed at the next server start`,
  INVALID_FILE_PATH: "a file or folder name in it is not allowed",
  NOT_SAVED: "the server could not save it",
  OLD_LAYOUT: "the folder is from an older version of the server",
};

export function createSkillsExtension(deps: Deps): Extension {
  return defineExtension({
    name: "skills",
    sections: [
      section("skills", async (input, context) => {
        const agent = await sessionAgent(deps.agents, input.read, context);
        const scopeId = agent?.scopeId ?? (await deps.scopes.root()).id;
        const [skills, unsaved] = await Promise.all([
          deps.skills.visibleFor(scopeId),
          agent === undefined ? [] : deps.skills.unsaved(scopeId),
        ]);
        return skillsSection(skills, unsaved, agent !== undefined);
      }),
    ],
  });
}

export function skillsSection(
  skills: readonly VisibleSkill[],
  unsaved: readonly UnsavedSkillDto[],
  canWrite = true,
): string {
  const path = (name: string) => `${SKILLS_GUEST_PATH}/${name}/${SKILL_FILE}`;
  const lines = [
    `Skills are procedures stored as folders in ${SKILLS_GUEST_PATH}. Each skill belongs to a scope: you see the skills of your scope and the scopes above it. When two of them have the same name, you see the one of the nearest scope.`,
    `Before a task that matches a skill's description, read its ${SKILL_FILE}.`,
    canWrite
      ? `When you work out a procedure worth repeating, save it as ${SKILLS_GUEST_PATH}/<name>/${SKILL_FILE}: front matter with name (lowercase letters, digits and hyphens, equal to the folder name) and description (when to use it), then the steps. You can add other files, such as scripts, next to it. Symbolic links are not allowed. A new skill belongs to your scope. Saves apply at once and every agent of your scope and the scopes below it sees them; deleting the folder deletes the skill. A skill is at most ${String(SKILL_MAX_MIB)} MiB and ${String(SKILL_MAX_ENTRIES)} files and folders. Only folders are kept in ${SKILLS_GUEST_PATH}.`
      : `${SKILLS_GUEST_PATH} is read-only for you.`,
    `Skills of a scope above yours are read-only: you cannot change, delete or rename them, or create a skill with the same name. To change one, ask the user, or send a message to an agent of the scope that owns it.`,
    "",
    ...(skills.length === 0 && unsaved.length === 0 ? ["(no skills yet)"] : []),
    ...skills.map((skill) => {
      const description = oneLine(
        skill.description,
        SKILL_DESCRIPTION_MAX_LENGTH,
      );
      const problems = skill.problems.map((problem) => PROBLEM_TEXT[problem]);
      return [
        `- ${skill.name}:`,
        description,
        problems.length === 0 ? "" : `(problem: ${problems.join(", ")})`,
        `(${path(skill.name)})`,
        skill.inherited
          ? `(read-only, scope ${skill.scope.slug})`
          : skill.overrides === null
            ? ""
            : `(overrides the skill of scope ${skill.overrides.slug})`,
      ]
        .filter((part) => part !== "")
        .join(" ");
    }),
    ...unsaved
      .slice(0, UNSAVED_SHOWN)
      .map(
        (folder) =>
          `- ${SKILLS_GUEST_PATH}/${JSON.stringify(oneLine(folder.name, SKILL_NAME_MAX_LENGTH))}: (not saved: ${UNSAVED_TEXT[folder.problem]})`,
      ),
    ...(unsaved.length > UNSAVED_SHOWN
      ? [
          `- ${String(unsaved.length - UNSAVED_SHOWN)} more folders are not saved`,
        ]
      : []),
  ];
  return lines.join("\n");
}

function oneLine(text: string, maxLength: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxLength ? `${flat.slice(0, maxLength)}…` : flat;
}
