import { cn } from "cn";
import {
  Children,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  useMemo,
} from "react";
import { type Components, defaultRehypePlugins, Streamdown } from "streamdown";

import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockLine,
} from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";

export function ChatMarkdown({
  text,
  streaming = false,
  className,
  fileLink,
}: {
  text: string;
  streaming?: boolean;
  className?: string;
  fileLink?: ComponentType<{ href: string; children: ReactNode }>;
}) {
  const components = useMemo<Components>(
    () =>
      fileLink === undefined
        ? markdownComponents
        : {
            ...markdownComponents,
            [FILE_LINK_TAG]: fileLink as ComponentType<Record<string, unknown>>,
          },
    [fileLink],
  );
  return (
    <Streamdown
      className={cn("flex flex-col gap-3 text-sm leading-relaxed", className)}
      components={components}
      isAnimating={streaming}
      mode={streaming ? "streaming" : "static"}
      controls={false}
      linkSafety={linkSafety}
      rehypePlugins={
        fileLink === undefined ? rehypePlugins : fileLinkRehypePlugins
      }
    >
      {text}
    </Streamdown>
  );
}

export function HighlightedCode({
  code,
  language,
  size = "default",
  className,
}: {
  code: string;
  language: string;
  size?: "default" | "sm";
  className?: string;
}) {
  const lines = useHighlightedCode(code, language);
  return (
    <CodeBlock size={size}>
      <CodeBlockActions>
        <CodeBlockCopyButton value={code} />
      </CodeBlockActions>
      <CodeBlockContent lineNumbers={size === "default"} className={className}>
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function MarkdownCode({
  className,
  children,
  ...props
}: ComponentProps<"code"> & { "data-block"?: unknown; node?: unknown }) {
  if (!("data-block" in props)) {
    return (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
        {children}
      </code>
    );
  }
  const language = /language-([^\s]+)/.exec(className ?? "")?.[1] ?? "";
  return (
    <HighlightedCode
      code={Children.toArray(children)
        .map((child) =>
          typeof child === "string" || typeof child === "number"
            ? String(child)
            : "",
        )
        .join("")}
      language={language}
    />
  );
}

const rehypePlugins = Object.entries(defaultRehypePlugins).flatMap(
  ([name, plugin]) => (name === "raw" ? [] : [plugin]),
);

const FILE_LINK_TAG = "file-link";

type MarkdownNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

function markFileLinks(node: MarkdownNode, insideLink = false) {
  const properties = node.properties ?? {};
  if (node.tagName === "img" && insideLink) {
    const alt = properties["alt"];
    node.type = "text";
    node.value =
      typeof alt === "string" && alt !== "" ? alt : String(properties["src"]);
    delete node.tagName;
    return;
  }
  const isLink = node.tagName === "a";
  const target =
    node.tagName === "a"
      ? properties["href"]
      : node.tagName === "img"
        ? properties["src"]
        : undefined;
  if (
    typeof target === "string" &&
    /^(?:\/skills\/|(?![a-z][a-z\d+.-]*:|[/#?]).)/i.test(target)
  ) {
    if (node.tagName === "img") {
      const alt = properties["alt"];
      node.children = [
        {
          type: "text",
          value: typeof alt === "string" && alt !== "" ? alt : target,
        },
      ];
    }
    node.tagName = FILE_LINK_TAG;
    node.properties = { href: target };
  }
  node.children?.forEach((child) => {
    markFileLinks(child, insideLink || isLink);
  });
}

const fileLinkRehypePlugins = Object.entries(defaultRehypePlugins).flatMap(
  ([name, plugin]) =>
    name === "raw"
      ? []
      : name === "harden"
        ? [
            () => (tree: MarkdownNode) => {
              markFileLinks(tree);
            },
            plugin,
          ]
        : [plugin],
);

const linkSafety = { enabled: false };

const markdownComponents: Components = {
  code: MarkdownCode,
  strong: ({ children }) => (
    <strong className="font-semibold">{children}</strong>
  ),
  h1: ({ children }) => <h3 className="text-base font-semibold">{children}</h3>,
  h2: ({ children }) => <h4 className="font-semibold">{children}</h4>,
  h3: ({ children }) => <h5 className="font-semibold">{children}</h5>,
  h4: ({ children }) => <h6 className="font-semibold">{children}</h6>,
  h5: ({ children }) => <h6 className="font-semibold">{children}</h6>,
  h6: ({ children }) => <h6 className="font-semibold">{children}</h6>,
  img: ({ src, alt }) =>
    typeof src === "string" && src.startsWith("streamdown:") ? (
      <span>{alt}</span>
    ) : typeof src === "string" ? (
      <a
        href={src}
        rel="noreferrer noopener"
        target="_blank"
        className="underline"
      >
        {alt === undefined || alt === "" ? src : alt}
      </a>
    ) : null,
};
