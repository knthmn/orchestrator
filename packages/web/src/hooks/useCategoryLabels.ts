import { useLingui } from "@lingui/react/macro";

import type { MemoryCategory } from "@/definitions/memory.defn";

export function useCategoryLabels() {
  const { t } = useLingui();
  const names: Record<MemoryCategory, string> = {
    preference: t`Preference`,
    convention: t`Convention`,
    lesson: t`Lesson`,
    fact: t`Fact`,
  };
  const headings: Record<MemoryCategory, string> = {
    preference: t`Preferences`,
    convention: t`Conventions`,
    lesson: t`Lessons`,
    fact: t`Facts`,
  };
  return {
    categoryName: (category: MemoryCategory) => names[category],
    categoryHeading: (category: MemoryCategory) => headings[category],
  };
}
