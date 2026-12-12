import { useLingui } from "@lingui/react/macro";

import type { AgentIcon } from "@/definitions/agent.defn";

export function useAgentIconLabels(): Record<
  AgentIcon,
  { label: string; meaning: string }
> {
  const { t } = useLingui();
  return {
    lead: {
      label: t`Lead`,
      meaning: t`Sets direction across teams or projects`,
    },
    coordinate: {
      label: t`Coordinate`,
      meaning: t`Plans and routes work between agents`,
    },
    plan: {
      label: t`Plan`,
      meaning: t`Breaks work into tasks and specs`,
    },
    build: {
      label: t`Build`,
      meaning: t`Implements features and changes`,
    },
    fix: {
      label: t`Fix`,
      meaning: t`Repairs and maintains existing work`,
    },
    review: {
      label: t`Review`,
      meaning: t`Checks the work of others`,
    },
    test: {
      label: t`Test`,
      meaning: t`Verifies that things behave as intended`,
    },
    integrate: {
      label: t`Integrate`,
      meaning: t`Merges, releases and deploys`,
    },
    operate: {
      label: t`Operate`,
      meaning: t`Runs and administers infrastructure`,
    },
    monitor: {
      label: t`Monitor`,
      meaning: t`Watches systems or sources and alerts`,
    },
    secure: {
      label: t`Secure`,
      meaning: t`Handles security and access`,
    },
    research: {
      label: t`Research`,
      meaning: t`Finds and reads sources`,
    },
    analyze: {
      label: t`Analyze`,
      meaning: t`Works with data and metrics`,
    },
    advise: {
      label: t`Advise`,
      meaning: t`Gives expert opinions`,
    },
    design: {
      label: t`Design`,
      meaning: t`Designs UI, UX and visuals`,
    },
    write: {
      label: t`Write`,
      meaning: t`Writes docs, posts and copy`,
    },
    translate: {
      label: t`Translate`,
      meaning: t`Translates languages and formats`,
    },
    support: {
      label: t`Support`,
      meaning: t`Answers requests from people`,
    },
    assist: {
      label: t`Assist`,
      meaning: t`Does personal tasks and errands`,
    },
    schedule: {
      label: t`Schedule`,
      meaning: t`Keeps time, reminders and routines`,
    },
    communicate: {
      label: t`Communicate`,
      meaning: t`Announces and reports`,
    },
    data: {
      label: t`Data`,
      meaning: t`Stores and moves data`,
    },
    finance: {
      label: t`Finance`,
      meaning: t`Handles money and accounts`,
    },
    teach: {
      label: t`Teach`,
      meaning: t`Explains and tutors`,
    },
    curate: {
      label: t`Curate`,
      meaning: t`Collects and organizes material`,
    },
    general: {
      label: t`General`,
      meaning: t`Fits no other meaning`,
    },
  };
}
