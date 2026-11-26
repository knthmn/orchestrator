import { posix } from "node:path";

import { parse as parseYaml } from "yaml";

export type DocPage = {
  path: string;
  title: string;
  description: string;
  order: number | undefined;
  text: string;
};

class DocError extends Error {
  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
    this.name = "DocError";
  }
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function parseDoc(path: string, text: string): DocPage {
  const match = FRONT_MATTER.exec(text);
  if (match === null) throw new DocError(path, "no front matter");
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    throw new DocError(path, "the front matter is not valid YAML");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new DocError(path, "the front matter is not a YAML mapping");
  }
  const { title, description, order } = data as Record<string, unknown>;
  if (typeof title !== "string" || title.trim() === "") {
    throw new DocError(path, "the front matter has no title");
  }
  if (typeof description !== "string" || description.trim() === "") {
    throw new DocError(path, "the front matter has no description");
  }
  if (order !== undefined && typeof order !== "number") {
    throw new DocError(path, "order is not a number");
  }
  return {
    path,
    title: title.trim(),
    description: description.replace(/\s+/g, " ").trim(),
    order,
    text,
  };
}

export function docPages(pages: Readonly<Record<string, string>>): DocPage[] {
  return Object.entries(pages)
    .map(([path, text]) => parseDoc(path, text))
    .sort((a, b) => {
      const folderA = posix.dirname(a.path);
      const folderB = posix.dirname(b.path);
      return (
        Number(folderA !== ".") - Number(folderB !== ".") ||
        folderA.localeCompare(folderB) ||
        (a.order ?? Number.MAX_SAFE_INTEGER) -
          (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.path.localeCompare(b.path)
      );
    });
}

const LINK = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function relativeLinks(page: DocPage): string[] {
  return [...page.text.matchAll(LINK)]
    .map((match) => match[1] ?? "")
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target))
    .filter((target) => !target.startsWith("#"))
    .map((target) =>
      posix.normalize(
        posix.join(posix.dirname(page.path), target.split("#")[0] ?? ""),
      ),
    );
}
