import { describe, expect, it } from "vite-plus/test";

import {
  fileLanguage,
  fileLevel,
  fileMimeType,
  isTooLargeToFormat,
  resolveFilePath,
  type SkillPageFile,
  withoutFrontMatter,
} from "./skillFiles";

const file = (path: string, size = 1): SkillPageFile => ({
  path,
  encoding: "utf8",
  size,
  text: "x",
});

describe("fileLevel", () => {
  it("puts SKILL.md first, then folders, then other files", () => {
    const files = [
      "z.md",
      "scripts/b/c.sh",
      "SKILL.md",
      "a.md",
      "scripts/a.sh",
    ];
    const root = fileLevel(
      files.map((path) => file(path)),
      "",
    );
    expect(root.first.map((item) => item.path)).toEqual(["SKILL.md"]);
    expect(root.folders).toEqual(["scripts"]);
    expect(root.rest.map((item) => item.path)).toEqual(["a.md", "z.md"]);
    const nested = fileLevel(
      files.map((path) => file(path)),
      "scripts/",
    );
    expect(nested.folders).toEqual(["b"]);
    expect(nested.rest.map((item) => item.path)).toEqual(["scripts/a.sh"]);
  });
});

describe("resolveFilePath", () => {
  it("resolves a link from the folder of the current file", () => {
    expect(resolveFilePath("deploy", "SKILL.md", "./docs/a.md#top")).toBe(
      "docs/a.md",
    );
    expect(resolveFilePath("deploy", "docs/a.md", "../run.sh")).toBe("run.sh");
    expect(resolveFilePath("deploy", "docs/a.md", "b%20c.md?x=1")).toBe(
      "docs/b c.md",
    );
    expect(resolveFilePath("deploy", "SKILL.md", "100%.md")).toBe("100%.md");
  });

  it("maps the skill's own path in the machine, and no other skill's", () => {
    expect(
      resolveFilePath("deploy", "docs/a.md", "/skills/deploy/bin/run.sh"),
    ).toBe("bin/run.sh");
    expect(
      resolveFilePath("deploy", "SKILL.md", "/skills/deploy-web/run.sh"),
    ).toBeUndefined();
  });
});

describe("withoutFrontMatter", () => {
  it("removes only a leading block", () => {
    expect(withoutFrontMatter("---\r\nname: a\r\n---\r\n# A\n")).toBe("# A\n");
    expect(withoutFrontMatter("# A\n---\nb\n---\n")).toBe("# A\n---\nb\n---\n");
  });
});

describe("fileLanguage", () => {
  it("uses the extension", () => {
    expect(fileLanguage("bin/run.sh")).toBe("sh");
    expect(fileLanguage("a.MJS")).toBe("javascript");
    expect(fileLanguage("Makefile")).toBe("text");
  });
});

describe("fileMimeType", () => {
  it("knows common binary types by extension", () => {
    expect(fileMimeType("assets/Logo.PNG")).toBe("image/png");
    expect(fileMimeType("data.bin")).toBeUndefined();
    expect(fileMimeType("a.constructor")).toBeUndefined();
  });
});

describe("isTooLargeToFormat", () => {
  it("limits the bytes and the lines", () => {
    expect(isTooLargeToFormat(file("a.md"))).toBe(false);
    expect(isTooLargeToFormat(file("a.md", 200 * 1024))).toBe(true);
    expect(
      isTooLargeToFormat({ ...file("a.csv"), text: "a\n".repeat(5000) }),
    ).toBe(true);
  });
});
