import { describe, expect, it } from "vite-plus/test";

import { docsSection } from "@/server/agents/docsExtension";
import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { docPages } from "@/server/docs/docPages";

describe("docsSection", () => {
  it("tells the agent to read the docs, which are read-only", () => {
    const [first] = docsSection([]).split("\n");
    expect(first).toContain("/docs");
    expect(first).toContain("read its page");
    expect(first).toContain("read-only");
  });

  it("lists every bundled page with its path and description", () => {
    const pages = docPages(BUNDLED_DOCS);
    const lines = docsSection(pages).split("\n").slice(1);
    expect(lines).toHaveLength(pages.length);
    for (const page of pages) {
      expect(lines).toContain(
        `- ${page.title} (/docs/${page.path}): ${page.description}`,
      );
    }
  });
});
