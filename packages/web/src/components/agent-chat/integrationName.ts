const names = new Map([
  ["github", "GitHub"],
  ["gitlab", "GitLab"],
  ["notion", "Notion"],
  ["plane", "Plane"],
  ["gmail", "Gmail"],
]);

export function integrationName(kind: string) {
  return names.get(kind) ?? kind;
}
