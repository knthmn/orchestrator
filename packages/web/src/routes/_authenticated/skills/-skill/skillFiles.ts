import {
  SKILL_FILE,
  type SkillDto,
  SKILLS_GUEST_PATH,
} from "@/definitions/skill.defn";

export type SkillPageFile = SkillDto["files"][number];

export type FileLevel = {
  first: SkillPageFile[];
  folders: string[];
  rest: SkillPageFile[];
};

export function fileLevel(
  files: readonly SkillPageFile[],
  prefix: string,
): FileLevel {
  const folders = new Set<string>();
  const own: SkillPageFile[] = [];
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const [name = "", ...rest] = file.path.slice(prefix.length).split("/");
    if (rest.length === 0) own.push(file);
    else folders.add(name);
  }
  own.sort((a, b) => a.path.localeCompare(b.path));
  return {
    first: own.filter((file) => file.path === SKILL_FILE),
    folders: [...folders].toSorted((a, b) => a.localeCompare(b)),
    rest: own.filter((file) => file.path !== SKILL_FILE),
  };
}

export function resolveFilePath(
  skillName: string,
  from: string,
  href: string,
): string | undefined {
  const target = decodePath(href.replace(/[?#].*$/, ""));
  const root = `${SKILLS_GUEST_PATH}/${skillName}/`;
  const absolute = target.startsWith("/");
  if (absolute && !target.startsWith(root)) return undefined;
  const parts = absolute ? [] : from.split("/").slice(0, -1);
  for (const part of (absolute ? target.slice(root.length) : target).split(
    "/",
  )) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function withoutFrontMatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

const FORMAT_MAX_BYTES = 100 * 1024;
const FORMAT_MAX_LINES = 2000;

export function isTooLargeToFormat(file: SkillPageFile): boolean {
  return (
    file.size > FORMAT_MAX_BYTES ||
    (file.text ?? "").split("\n").length > FORMAT_MAX_LINES
  );
}

const languages = new Map(
  Object.entries({
    cjs: "javascript",
    mjs: "javascript",
    cts: "typescript",
    mts: "typescript",
  }),
);

export function fileLanguage(path: string): string {
  const extension = fileExtension(path);
  if (extension === "") return "text";
  return languages.get(extension) ?? extension;
}

const mimeTypes = new Map(
  Object.entries({
    avif: "image/avif",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    gif: "image/gif",
    gz: "application/gzip",
    ico: "image/x-icon",
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
    otf: "font/otf",
    pdf: "application/pdf",
    png: "image/png",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    sqlite: "application/vnd.sqlite3",
    tar: "application/x-tar",
    ttf: "font/ttf",
    wasm: "application/wasm",
    webp: "image/webp",
    woff: "font/woff",
    woff2: "font/woff2",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    zip: "application/zip",
  }),
);

export function fileMimeType(path: string): string | undefined {
  return mimeTypes.get(fileExtension(path));
}

export function isMarkdown(path: string): boolean {
  return ["md", "markdown"].includes(fileExtension(path));
}

function fileExtension(path: string): string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
}
