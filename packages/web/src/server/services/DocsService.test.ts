// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { DocsService } from "@/server/services/DocsService";

const page = (title: string) =>
  `---\ntitle: ${title}\ndescription: About ${title}.\n---\n\n# ${title}\n`;

describe("DocsService", () => {
  let dataDir: string;
  let runner: TestLocalRunner;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "docs-service-"));
    runner = new TestLocalRunner(join(dataDir, "runner"));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("writes the pages, removes stale files and mounts the folder read-only at /docs", async () => {
    const docsDir = join(dataDir, "docs");
    mkdirSync(join(docsDir, "old"), { recursive: true });
    writeFileSync(join(docsDir, "old", "gone.md"), "stale");
    writeFileSync(join(docsDir, "index.md"), "stale");
    const docs = new DocsService(
      { dataDir, runner },
      { "index.md": page("Index"), "features/a.md": page("A") },
    );

    await docs.start();

    expect(readFileSync(join(docsDir, "index.md"), "utf8")).toBe(page("Index"));
    expect(readFileSync(join(docsDir, "features", "a.md"), "utf8")).toBe(
      page("A"),
    );
    expect(existsSync(join(docsDir, "old"))).toBe(false);
    expect(runner.sharedMounts.get("/docs")).toEqual({
      hostPath: docsDir,
      readOnly: true,
    });
  });

  it("parses the pages for the prompt", () => {
    const docs = new DocsService(
      { dataDir, runner },
      { "features/a.md": page("A"), "index.md": page("Index") },
    );
    expect(docs.pages.map((doc) => doc.path)).toEqual([
      "index.md",
      "features/a.md",
    ]);
  });

  it("rejects instead of throwing when the folder cannot be made", async () => {
    writeFileSync(join(dataDir, "docs"), "a file");
    const docs = new DocsService({ dataDir, runner }, {});

    await expect(docs.start()).rejects.toThrow();
  });
});
