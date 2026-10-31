import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

type AxeResults = Awaited<ReturnType<AxeBuilder["analyze"]>>;
type Violation = AxeResults["violations"][number];

// axe's other rulesets ("best-practice", "experimental") flag non-defects.
const wcagAaTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

export async function scanForA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagAaTags).analyze();
  return results.violations;
}

export function summarizeViolations(violations: Violation[]) {
  // Raw violations embed full node HTML, making assertion diffs unreadable.
  return violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.target.join(" ")),
  }));
}
