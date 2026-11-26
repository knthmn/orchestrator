import { describe, expect, it } from "vite-plus/test";

import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { docPages, parseDoc, relativeLinks } from "@/server/docs/docPages";

const page = (front: string, body = "# Page\n") =>
  `---\n${front}\n---\n\n${body}`;

describe("parseDoc", () => {
  it("reads the title, description and order", () => {
    expect(
      parseDoc(
        "a.md",
        page("title: A\ndescription: |\n  About A.\n  Read it.\norder: 2"),
      ),
    ).toMatchObject({
      path: "a.md",
      title: "A",
      description: "About A. Read it.",
      order: 2,
    });
  });

  it.each([
    ["# No front matter\n", "no front matter"],
    [page("title: [a"), "not valid YAML"],
    [page("- a"), "not a YAML mapping"],
    [page("description: D"), "no title"],
    [page("title: T"), "no description"],
    [page("title: T\ndescription: D\norder: first"), "order is not a number"],
  ])("refuses a page: %j", (text, problem) => {
    expect(() => parseDoc("bad.md", text)).toThrow(problem);
  });
});

describe("docPages", () => {
  it("puts root pages first, then folders, by order and path", () => {
    const pages = docPages({
      "features/b.md": page("title: B\ndescription: D"),
      "features/a.md": page("title: A\ndescription: D\norder: 2"),
      "features/c.md": page("title: C\ndescription: D\norder: 1"),
      "setup/x.md": page("title: X\ndescription: D"),
      "index.md": page("title: I\ndescription: D"),
    });
    expect(pages.map((doc) => doc.path)).toEqual([
      "index.md",
      "features/c.md",
      "features/a.md",
      "features/b.md",
      "setup/x.md",
    ]);
  });
});

describe("relativeLinks", () => {
  it("resolves relative links and skips URLs and anchors", () => {
    const [doc] = docPages({
      "features/a.md": page(
        "title: A\ndescription: D",
        '[b](b.md) [t](c.md "Title") [s](../setup/x.md#part) [top](#here) [web](https://example.com/c.md) [mail](mailto:a@b.c)',
      ),
    });
    expect(doc === undefined ? [] : relativeLinks(doc)).toEqual([
      "features/b.md",
      "features/c.md",
      "setup/x.md",
    ]);
  });
});

describe("the bundled docs", () => {
  const pages = docPages(BUNDLED_DOCS);
  const paths = new Set(pages.map((doc) => doc.path));

  it("include the index and every feature page", () => {
    expect(paths).toContain("index.md");
    expect(paths).toContain("features/agents.md");
    expect(pages.length).toBeGreaterThan(10);
  });

  it("have only relative links that resolve", () => {
    const broken = pages.flatMap((doc) =>
      relativeLinks(doc)
        .filter((target) => !paths.has(target))
        .map((target) => `${doc.path} -> ${target}`),
    );
    expect(broken).toEqual([]);
  });

  it("are all linked from the index", () => {
    const index = pages.find((doc) => doc.path === "index.md");
    const linked = new Set(index === undefined ? [] : relativeLinks(index));
    expect(
      [...paths].filter((path) => path !== "index.md" && !linked.has(path)),
    ).toEqual([]);
  });
});
