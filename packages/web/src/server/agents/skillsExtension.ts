import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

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
import type { AgentRow } from "@/server/services/AgentService";
import { managesLocal } from "@/server/services/scopeAuthority";
import type { SkillError, VisibleSkill } from "@/server/services/SkillService";

import { sessionAgent } from "./sessionAgent";
import { failure, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "skills">;

export type SkillsExtensions = { skills: Extension; skillsManage: Extension };

const SkillIdParameter = Type.String({
  format: "uuid",
  description: "The skill's ID, from list_global_skills.",
});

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
  NAME_TAKEN:
    "your scope uses a global skill with this name; rename the folder or ask to disable the global skill",
  OLD_LAYOUT: "the folder is from an older version of the server",
};

export function createSkillsExtensions(deps: Deps): SkillsExtensions {
  const caller = (read: Pick<ToolExecutionApi, "snapshot">, context: Context) =>
    sessionAgent(deps.agents, read, context);
  const notDesk = failure("This session is not an agent's desk.");

  const listGlobal = defineTool({
    name: "list_global_skills",
    description:
      "List the global skills that every scope can enable: ID, name, owner scope, whether your scope enabled it, and description. Give query to search names and descriptions. Give id to read one skill's SKILL.md.",
    parameters: Type.Object({
      query: Type.Optional(Type.String({ maxLength: 200 })),
      id: Type.Optional(SkillIdParameter),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await caller(api, context);
      if (agent === undefined) return notDesk;
      if (args.id !== undefined) {
        const found = await deps.skills.getGlobal(args.id);
        if (found.isErr()) {
          return failure(
            "No global skill has this ID. Use list_global_skills to find it.",
          );
        }
        const { skill, skillFile } = found.value;
        return text(
          [
            describeGlobal(skill, agent.scopeId),
            "",
            skillFile?.encoding === "utf8"
              ? skillFile.content
              : `(${SKILL_FILE} is missing or not text)`,
          ].join("\n"),
        );
      }
      const skills = await deps.skills.listGlobal(args.query ?? "");
      return text(
        skills.length === 0
          ? "No global skills match."
          : skills
              .map((skill) => describeGlobal(skill, agent.scopeId))
              .join("\n"),
      );
    },
  });

  const manager = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await caller(read, context);
    if (agent === undefined) return notDesk;
    if (!managesLocal(agent, agent.scopeId)) {
      return failure(
        "You do not manage your scope, so you cannot enable or disable global skills.",
      );
    }
    return agent;
  };

  const enable = defineTool({
    name: "enable_skill",
    description:
      "Enable a global skill for your scope: its agents can then read and use it in /skills, but not change it.",
    parameters: Type.Object({ id: SkillIdParameter }),
    execute: async (args, api, context) => {
      const agent = await manager(api, context);
      if (!("managesScope" in agent)) return agent;
      const enabled = await deps.skills.enable(args.id, agent.scopeId, {
        agentId: agent.id,
      });
      return enabled.isOk()
        ? text(
            "Enabled. Your scope's agents see the skill from their next turn.",
          )
        : failure(skillErrorText(enabled.error));
    },
  });

  const disable = defineTool({
    name: "disable_skill",
    description: "Disable a global skill that your scope enabled.",
    parameters: Type.Object({ id: SkillIdParameter }),
    execute: async (args, api, context) => {
      const agent = await manager(api, context);
      if (!("managesScope" in agent)) return agent;
      const disabled = await deps.skills.disable(args.id, agent.scopeId, {
        agentId: agent.id,
      });
      return disabled.isOk()
        ? text("Disabled.")
        : failure(
            disabled.error.type === "SKILL_FORBIDDEN"
              ? skillErrorText(disabled.error)
              : "Your scope has not enabled a global skill with this ID.",
          );
    },
  });

  return {
    skills: defineExtension({
      name: "skills",
      sections: [
        section("skills", async (input, context) => {
          const agent = await caller(input.read, context);
          if (agent === undefined) return skillsSection([], [], false);
          const [skills, unsaved] = await Promise.all([
            deps.skills.visibleFor(agent.scopeId),
            deps.skills.unsaved(agent.scopeId),
          ]);
          return skillsSection(
            skills,
            unsaved,
            true,
            managesLocal(agent, agent.scopeId),
          );
        }),
      ],
      tools: [listGlobal],
    }),
    skillsManage: defineExtension({
      name: "skills-manage",
      tools: [enable, disable],
    }),
  };
}

function describeGlobal(
  skill: {
    id: string;
    name: string;
    description: string;
    scope: { id: string; slug: string };
    usedBy: readonly { scope: { id: string } }[];
  },
  scopeId: string,
): string {
  const state =
    skill.scope.id === scopeId
      ? "your scope owns it"
      : skill.usedBy.some((used) => used.scope.id === scopeId)
        ? "enabled for your scope"
        : "not enabled for your scope";
  return `- ${skill.name} (id ${skill.id}, scope ${skill.scope.slug}, ${state}): ${oneLine(skill.description, SKILL_DESCRIPTION_MAX_LENGTH)}`;
}

function skillErrorText(error: SkillError): string {
  switch (error.type) {
    case "SKILL_NAME_TAKEN":
      return `Your scope already has a skill named ${error.data.name} (scope ${error.data.scope}). Ask a person to resolve the clash.`;
    case "SKILL_FOLDER_TAKEN":
      return "Your scope has a folder with this name in /skills that is not saved. Rename or remove it first.";
    case "SKILL_FORBIDDEN":
      return "You no longer manage your scope, so you cannot enable or disable global skills.";
    case "SKILL_OWN_SCOPE":
      return "Your scope owns this skill, so it is already in /skills.";
    case "SKILL_NOT_PUBLISHED":
    case "SKILL_NOT_FOUND":
      return "No global skill has this ID. Use list_global_skills to find it.";
    default:
      return "The skill could not be enabled.";
  }
}

export function skillsSection(
  skills: readonly VisibleSkill[],
  unsaved: readonly UnsavedSkillDto[],
  canWrite = true,
  manages = false,
): string {
  const path = (name: string) => `${SKILLS_GUEST_PATH}/${name}/${SKILL_FILE}`;
  const lines = [
    `Skills are procedures stored as folders in ${SKILLS_GUEST_PATH}: the skills of your scope and the global skills your scope enabled.`,
    `Before a task that matches a skill's description, read its ${SKILL_FILE}.`,
    canWrite
      ? `When you work out a procedure worth repeating, save it as ${SKILLS_GUEST_PATH}/<name>/${SKILL_FILE}: front matter with name (lowercase letters, digits and hyphens, equal to the folder name) and description (when to use it), then the steps. You can add other files, such as scripts, next to it. Symbolic links are not allowed. A new skill belongs to your scope. Saves apply at once and every agent of your scope sees them; deleting the folder deletes the skill. A skill is at most ${String(SKILL_MAX_MIB)} MiB and ${String(SKILL_MAX_ENTRIES)} files and folders. Only folders are kept in ${SKILLS_GUEST_PATH}.`
      : `${SKILLS_GUEST_PATH} is read-only for you.`,
    ...(canWrite
      ? [
          "Global skills of other scopes are read-only. To change one, message an agent of the scope that owns it. A global skill of your scope is used by other scopes too: changes reach them at once.",
        ]
      : []),
    ...(manages
      ? [
          "Find global skills with list_global_skills and enable them for your scope with enable_skill.",
        ]
      : []),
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
        skill.enabled
          ? `(global, read-only, scope ${skill.scope.slug})`
          : skill.publishedAt === null
            ? ""
            : "(global, used by other scopes)",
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
