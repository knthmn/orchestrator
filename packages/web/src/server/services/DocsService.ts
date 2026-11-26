import { mkdirSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

import { DOCS_GUEST_PATH } from "@/definitions/docs.defn";
import type { Cradle } from "@/server/cradle";
import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { type DocPage, docPages } from "@/server/docs/docPages";

type Deps = Pick<Cradle, "dataDir" | "runner">;

export class DocsService {
  readonly hostDir: string;
  readonly pages: readonly DocPage[];
  #started: Promise<void> | undefined;

  constructor(
    private readonly deps: Deps,
    bundled: Readonly<Record<string, string>> = BUNDLED_DOCS,
  ) {
    this.hostDir = join(deps.dataDir, "docs");
    this.pages = docPages(bundled);
    deps.runner.setSharedMount(DOCS_GUEST_PATH, {
      hostPath: this.hostDir,
      readOnly: true,
    });
  }

  start(): Promise<void> {
    try {
      mkdirSync(this.hostDir, { recursive: true });
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    this.#started ??= this.#install().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  async #install(): Promise<void> {
    const wanted = new Set(
      this.pages.map((page) => join(...page.path.split("/"))),
    );
    for (const file of await listFiles(this.hostDir)) {
      if (!wanted.has(file))
        await rm(join(this.hostDir, file), { force: true });
    }
    for (const page of this.pages) {
      const target = join(this.hostDir, ...page.path.split("/"));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, page.text, { mode: 0o644 });
    }
    await removeEmptyFolders(this.hostDir);
  }
}

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));
}

async function removeEmptyFolders(root: string): Promise<void> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const folders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort((a, b) => b.split(sep).length - a.split(sep).length);
  for (const folder of folders) {
    if ((await readdir(folder)).length === 0)
      await rm(folder, { recursive: true });
  }
}
