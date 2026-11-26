const pages = import.meta.glob<string>("../../../../../docs/en/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const ROOT = "/docs/en/";

export const BUNDLED_DOCS: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(pages).map(([path, text]) => [
      path.slice(path.indexOf(ROOT) + ROOT.length),
      text,
    ]),
  );
