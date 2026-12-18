import { useLingui } from "@lingui/react/macro";

import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE,
  SKILL_MAX_ENTRIES,
  SKILL_MAX_MIB,
  SKILL_NAME_MAX_LENGTH,
  type SkillProblem,
  type UnsavedSkillProblem,
} from "@/definitions/skill.defn";

export function useSkillProblemText() {
  const { t, i18n } = useLingui();
  const numbers = new Intl.NumberFormat(i18n.locale);
  const descriptionMax = numbers.format(SKILL_DESCRIPTION_MAX_LENGTH);
  const nameMax = numbers.format(SKILL_NAME_MAX_LENGTH);
  const sizeMax = numbers.format(SKILL_MAX_MIB);
  const entriesMax = numbers.format(SKILL_MAX_ENTRIES);
  const file = SKILL_FILE;
  const problem = (code: SkillProblem): string => {
    switch (code) {
      case "SKILL_FILE_MISSING":
        return t`The ${file} file is missing.`;
      case "SKILL_FILE_NOT_TEXT":
        return t`The ${file} file is not text.`;
      case "NO_FRONT_MATTER":
        return t`${file} does not start with front matter.`;
      case "INVALID_FRONT_MATTER":
        return t`The front matter of ${file} is not valid YAML.`;
      case "NAME_MISMATCH":
        return t`The name in the front matter is not the skill name.`;
      case "DESCRIPTION_MISSING":
        return t`The front matter has no description.`;
      case "DESCRIPTION_TOO_LONG":
        return t`The description is longer than ${descriptionMax} characters.`;
    }
  };
  const unsaved = (code: UnsavedSkillProblem): string => {
    switch (code) {
      case "INVALID_FOLDER_NAME":
        return t`The folder name can have only lowercase letters, digits and single hyphens, at most ${nameMax} characters.`;
      case "TOO_LARGE":
        return t`The folder is larger than ${sizeMax} MiB.`;
      case "TOO_MANY_FILES":
        return t`The folder has more than ${entriesMax} files and folders.`;
      case "NOT_A_FOLDER":
        return t`This is a file, not a folder. It is removed at the next server start.`;
      case "INVALID_FILE_PATH":
        return t`A file or folder name in it is not allowed.`;
      case "NOT_SAVED":
        return t`The server could not save it.`;
      case "NAME_TAKEN":
        return t`The scope uses a global skill with this name. Rename the folder or disable the global skill.`;
      case "OLD_LAYOUT":
        return t`This folder is from an older version of the server and was never saved. Agents cannot see it. Copy what you need from the skills folder in the server's data folder, then delete it there.`;
    }
  };
  return { problem, unsaved };
}
