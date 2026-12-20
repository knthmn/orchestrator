import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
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
import { administers, managesLocal } from "@/server/services/scopeAuthority";
import type { SkillError, VisibleSkill } from "@/server/services/SkillService";

import { sessionAgent } from "./sessionAgent";
import { failure, notAdministrator, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "scopes" | "skills">;

export type SkillsExtensions = {
  skills: Extension;
  skillsManage: Extension;
  skillsAdminister: Extension;
};

const SkillIdParameter = Type.String({
  format: "uuid",
  description: "The skill's ID, from list_global_skills.",
});

const SkillRefParameters = Type.Object({
  scope: Type.String({
    minLength: 1,
    description:
      "The slug of the skill's scope. Use list_scopes to see the slugs.",
  }),
  name: Type.String({
    minLength: 1,
    maxLength: SKILL_NAME_MAX_LENGTH,
    pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
    description:
      "The skill's name, equal to its folder name: lowercase letters, digits and single hyphens.",
  }),
});

const UNSAVED_SHOWN = 20;
const LISTED_SKILLS_MAX = 200;
const READ_TEXT_MAX = 50_000;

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
    scope: string | undefined,
  ): Promise<{ agent: AgentRow; scopeId: string } | ToolExecutionResult> => {
    const agent = await caller(read, context);
    if (agent === undefined) return notDesk;
    if (scope === undefined) {
      return managesLocal(agent, agent.scopeId) || administers(agent)
        ? { agent, scopeId: agent.scopeId }
        : failure(
            "You do not manage your scope, so you cannot enable or disable global skills.",
          );
    }
    if (!administers(agent)) {
      return failure(
        "Only administrators give scope. Leave it out to use your own scope.",
      );
    }
    const found = await deps.scopes.getBySlug(scope);
    return found.isErr()
      ? failure("No scope has this slug. Use list_scopes to see the slugs.")
      : { agent, scopeId: found.value.id };
  };

  const ScopeOption = Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "Administrators only: the slug of the scope to change. Leave it out for your own scope.",
    }),
  );

  const enable = defineTool({
    name: "enable_skill",
    description:
      "Enable a global skill for your scope: its agents can then read and use it in /skills, but not change it.",
    parameters: Type.Object({ id: SkillIdParameter, scope: ScopeOption }),
    execute: async (args, api, context) => {
      const target = await manager(api, context, args.scope);
      if (!("scopeId" in target)) return target;
      const enabled = await deps.skills.enable(args.id, target.scopeId, {
        agentId: target.agent.id,
      });
      if (enabled.isErr() && args.scope !== undefined) {
        return failure(enableErrorText(enabled.error, args.scope));
      }
      return enabled.isOk()
        ? text(
            args.scope === undefined
              ? "Enabled. Your scope's agents see the skill from their next turn."
              : `Enabled for @${args.scope}. Its agents see the skill from their next turn.`,
          )
        : failure(skillErrorText(enabled.error));
    },
  });

  const disable = defineTool({
    name: "disable_skill",
    description: "Disable a global skill that your scope enabled.",
    parameters: Type.Object({ id: SkillIdParameter, scope: ScopeOption }),
    execute: async (args, api, context) => {
      const target = await manager(api, context, args.scope);
      if (!("scopeId" in target)) return target;
      const disabled = await deps.skills.disable(args.id, target.scopeId, {
        agentId: target.agent.id,
      });
      if (disabled.isErr() && args.scope !== undefined) {
        return failure(
          disabled.error.type === "SKILL_NOT_FOUND"
            ? `@${args.scope} has not enabled a global skill with this ID.`
            : adminSkillErrorText(disabled.error),
        );
      }
      return disabled.isOk()
        ? text("Disabled.")
        : failure(
            disabled.error.type === "SKILL_FORBIDDEN"
              ? skillErrorText(disabled.error)
              : "Your scope has not enabled a global skill with this ID.",
          );
    },
  });

  const administrator = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await caller(read, context);
    if (agent === undefined) return notDesk;
    if (!administers(agent)) {
      return notAdministrator;
    }
    return agent;
  };

  const publish = defineTool({
    name: "publish_skill",
    description:
      "Publish a skill of any scope, so every scope can find it with list_global_skills and its managers can enable it. Publishing enables it nowhere. Publish only on a person's request.",
    parameters: SkillRefParameters,
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const published = await deps.skills.publish(args, { agentId: agent.id });
      if (published.isErr())
        return failure(adminSkillErrorText(published.error));
      const skill = published.value;
      return text(
        `Published ${skill.name} of @${skill.scope.slug} (id ${skill.id}). It is enabled in ${usedByText(skill.usedBy)}.`,
      );
    },
  });

  const unpublishOnce = async (
    ref: { scope: string; name: string },
    agentId: string,
  ) => {
    const unpublished = await deps.skills.unpublish(ref, { agentId });
    return unpublished.isErr()
      ? { error: adminSkillErrorText(unpublished.error) }
      : {
          name: unpublished.value.skill.name,
          scope: unpublished.value.skill.scope.slug,
          lostBy: unpublished.value.lostBy,
        };
  };

  const unpublish = defineTool({
    name: "unpublish_skill",
    description:
      "Unpublish a skill of any scope. Every scope that enabled it loses it at once, and publishing again restores none of them. Unpublish only on a person's request.",
    parameters: SkillRefParameters,
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      type Unpublished =
        | { error: string }
        | { name: string; scope: string; lostBy: string[] };
      const stored = await api.memo<Unpublished>("unpublished", context);
      const result =
        stored ??
        (await api.memo<Unpublished>(
          "unpublished",
          await unpublishOnce(args, agent.id),
          context,
        ));
      if ("error" in result) return failure(result.error);
      return text(
        `Unpublished ${result.name} of @${result.scope}. ${lostText(result.lostBy)} Publishing it again enables it nowhere.`,
      );
    },
  });

  const once = async <T extends JsonValue>(
    api: Pick<ToolExecutionApi, "memo">,
    key: string,
    run: () => Promise<T>,
    context: Context,
  ): Promise<T> =>
    (await api.memo<T>(key, context)) ??
    (await api.memo<T>(key, await run(), context));

  const list = defineTool({
    name: "list_skills",
    description:
      "List the skills of every scope, or of one scope: name, scope slug, whether it is published and which scopes enabled it, and description. Give query to search names and descriptions.",
    parameters: Type.Object({
      scope: Type.Optional(
        Type.String({ minLength: 1, description: "Only this scope's slug." }),
      ),
      query: Type.Optional(Type.String({ maxLength: 200 })),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const needle = (args.query ?? "").trim().toLocaleLowerCase();
      const skills = (await deps.skills.list()).filter(
        (skill) =>
          (args.scope === undefined || skill.scope.slug === args.scope) &&
          `${skill.name}\n${skill.description}`
            .toLocaleLowerCase()
            .includes(needle),
      );
      return text(
        skills.length === 0
          ? "No skills match."
          : [
              ...skills
                .slice(0, LISTED_SKILLS_MAX)
                .map(
                  (skill) =>
                    `- ${skill.name} (scope ${skill.scope.slug}, ${skill.publishedAt === null ? "not published" : `published, enabled in ${usedByText(skill.usedBy)}`}): ${oneLine(skill.description, SKILL_DESCRIPTION_MAX_LENGTH)}`,
                ),
              ...(skills.length > LISTED_SKILLS_MAX
                ? [
                    `${String(skills.length - LISTED_SKILLS_MAX)} more skills match. Give scope or query to narrow the list.`,
                  ]
                : []),
            ].join("\n"),
      );
    },
  });

  const read = defineTool({
    name: "read_skill",
    description: `Read a skill of any scope: its files with sizes, and the text of one file, ${SKILL_FILE} unless you give path.`,
    parameters: Type.Object({
      ...SkillRefParameters.properties,
      path: Type.Optional(
        Type.String({
          minLength: 1,
          description: "A file path inside the skill folder.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const found = await deps.skills.get(args);
      if (found.isErr()) return failure(adminSkillErrorText(found.error));
      const skill = found.value;
      const path = args.path ?? SKILL_FILE;
      const file = skill.files.find((entry) => entry.path === path);
      return text(
        [
          `${skill.name} of @${skill.scope.slug}, ${skill.publishedAt === null ? "not published" : `published, enabled in ${usedByText(skill.usedBy)}`}.`,
          "Files:",
          ...skill.files.map(
            (entry) => `- ${entry.path} (${String(entry.size)} bytes)`,
          ),
          "",
          file === undefined
            ? `${path} is not in this skill.`
            : file.text === null
              ? `${path} is not text.`
              : file.text.length > READ_TEXT_MAX
                ? `${path}, first ${String(READ_TEXT_MAX)} characters of ${String(file.text.length)}:\n${file.text.slice(0, READ_TEXT_MAX)}`
                : `${path}:\n${file.text}`,
        ].join("\n"),
      );
    },
  });

  const save = defineTool({
    name: "save_skill",
    description: `Create or change a skill of any scope. files maps paths to their full text; other files stay. A new skill needs ${SKILL_FILE} with front matter (name equal to the skill name, and description). Changes reach the scope's agents, and every scope that enabled the skill, at once. Change another scope's skill only on a person's request.`,
    parameters: Type.Object({
      ...SkillRefParameters.properties,
      files: Type.Record(Type.String({ minLength: 1 }), Type.String(), {
        description: "File paths inside the skill folder and their text.",
      }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const result = await once<{ error: string } | { text: string }>(
        api,
        "saved",
        async () => {
          const saved = await deps.skills.save(
            { scope: args.scope, name: args.name, textFiles: args.files },
            { agentId: agent.id },
            { create: true },
          );
          if (saved.isErr()) return { error: adminSkillErrorText(saved.error) };
          const skill = saved.value;
          const problems = skill.problems.map(
            (problem) => PROBLEM_TEXT[problem],
          );
          return {
            text: `Saved ${skill.name} of @${skill.scope.slug}.${skill.publishedAt === null ? "" : ` It is enabled in ${usedByText(skill.usedBy)}.`}${problems.length === 0 ? "" : ` Problem: ${problems.join(", ")}.`}`,
          };
        },
        context,
      );
      return "error" in result ? failure(result.error) : text(result.text);
    },
  });

  const remove = defineTool({
    name: "delete_skill",
    description:
      "Delete a skill of any scope. If it is published, every scope that enabled it loses it at once. Delete only on a person's request.",
    parameters: SkillRefParameters,
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const result = await once<{ error: string } | { lostBy: string[] }>(
        api,
        "deleted",
        async () => {
          const deleted = await deps.skills.delete(args, { agentId: agent.id });
          return deleted.isErr()
            ? { error: adminSkillErrorText(deleted.error) }
            : deleted.value;
        },
        context,
      );
      if ("error" in result) return failure(result.error);
      return text(
        `Deleted ${args.name} of @${args.scope}. ${lostText(result.lostBy)}`,
      );
    },
  });

  const move = defineTool({
    name: "move_skill",
    description:
      "Move a skill to another scope, whose agents can then edit it. Scopes that enabled it keep it, except the new owner, which now owns it.",
    parameters: Type.Object({
      ...SkillRefParameters.properties,
      to: Type.String({
        minLength: 1,
        description: "The slug of the scope to move the skill to.",
      }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const target = await deps.scopes.getBySlug(args.to);
      if (target.isErr()) {
        return failure(
          "No scope has the slug in to. Use list_scopes to see the slugs.",
        );
      }
      if (target.value.slug === args.scope) {
        return failure("The skill is already in this scope.");
      }
      const result = await once<{ error: string } | { usedBy: string }>(
        api,
        "moved",
        async () => {
          const moved = await deps.skills.move(
            { scope: args.scope, name: args.name },
            target.value.id,
            { agentId: agent.id },
          );
          return moved.isErr()
            ? { error: adminSkillErrorText(moved.error) }
            : { usedBy: usedByText(moved.value.usedBy) };
        },
        context,
      );
      if ("error" in result) return failure(result.error);
      return text(
        `Moved ${args.name} from @${args.scope} to @${args.to}. It is enabled in ${result.usedBy}.`,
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
    skillsAdminister: defineExtension({
      name: "skills-administer",
      tools: [list, read, save, remove, move, publish, unpublish],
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

function enableErrorText(error: SkillError, scope: string): string {
  switch (error.type) {
    case "SKILL_FORBIDDEN":
      return adminSkillErrorText(error);
    case "SKILL_OWN_SCOPE":
      return `@${scope} owns this skill, so it is already in its /skills.`;
    case "SKILL_FOLDER_TAKEN":
      return `@${scope} has a folder with this name in /skills that is not saved.`;
    case "SKILL_NAME_TAKEN":
      return `@${scope} already has a skill named ${error.data.name} (scope ${error.data.scope}).`;
    case "SKILL_NOT_PUBLISHED":
    case "SKILL_NOT_FOUND":
      return "No global skill has this ID. Use list_global_skills to find it.";
    default:
      return "The skill could not be enabled.";
  }
}

function adminSkillErrorText(error: SkillError): string {
  switch (error.type) {
    case "SKILL_NOT_FOUND":
      return "No skill has this name in this scope. Use list_skills to find it.";
    case "SKILL_FORBIDDEN":
      return "You are no longer an administrator. A person grants this capability.";
    case "SKILL_EXISTS":
      return "That scope already has a skill with this name.";
    case "SKILL_NAME_TAKEN":
      return `That scope uses a global skill named ${error.data.name} of @${error.data.scope}. Choose another name or disable that skill first.`;
    case "SCOPE_NOT_FOUND":
      return "No scope has this slug. Use list_scopes to see the slugs.";
    case "INVALID_FILE_PATH":
      return `A file path is not allowed, or a new skill has no ${SKILL_FILE}.`;
    case "SKILL_TOO_LARGE":
      return `The skill would be larger than ${String(SKILL_MAX_MIB)} MiB or ${String(SKILL_MAX_ENTRIES)} files and folders.`;
    default:
      return "The skill could not be changed.";
  }
}

function lostText(lostBy: readonly string[]): string {
  return lostBy.length === 0
    ? "No scope had enabled it."
    : `These scopes lost it: ${lostBy.map((slug) => `@${slug}`).join(", ")}.`;
}

function usedByText(usedBy: readonly { scope: { slug: string } }[]): string {
  return usedBy.length === 0
    ? "no scope yet"
    : usedBy.map((used) => `@${used.scope.slug}`).join(", ");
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
