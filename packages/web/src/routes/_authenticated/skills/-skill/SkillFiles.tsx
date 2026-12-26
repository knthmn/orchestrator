import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
} from "lucide-react";
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  ChatMarkdown,
  HighlightedCode,
} from "@/components/agent-chat/ChatMarkdown";
import { ListSearch } from "@/components/page/ListToolbar";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
} from "@/components/ui/code-block";
import { SKILL_FILE, type SkillDto } from "@/definitions/skill.defn";

import {
  fileLanguage,
  fileLevel,
  fileMimeType,
  isMarkdown,
  isTooLargeToFormat,
  resolveFilePath,
  type SkillPageFile,
  withoutFrontMatter,
} from "./skillFiles";

const SEARCH_ABOVE = 10;
const CLOSE_FOLDERS_ABOVE = 20;

const FileContext = createContext<{
  skill: SkillDto;
  path: string;
  onFollow: () => void;
} | null>(null);

export function SkillFiles({
  skill,
  path,
}: {
  skill: SkillDto;
  path: string | undefined;
}) {
  const file = skill.files.find((item) => item.path === path) ?? skill.files[0];
  const currentPath = file?.path;
  const contentRef = useRef<HTMLElement>(null);
  const followed = useRef(false);
  useEffect(() => {
    if (!followed.current) return;
    followed.current = false;
    contentRef.current?.focus();
  }, [currentPath]);
  if (file === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>This skill has no files</Trans>
      </p>
    );
  }
  const multiple = skill.files.length > 1;
  return (
    <div
      className={cn(
        "grid min-w-0 gap-4",
        multiple && "md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8",
      )}
    >
      {multiple ? <FilePicker skill={skill} path={file.path} /> : null}
      <section
        ref={contentRef}
        tabIndex={-1}
        aria-label={file.path}
        className={cn(
          "min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4",
          !multiple && "max-w-3xl",
        )}
      >
        <FileContext
          value={{
            skill,
            path: file.path,
            onFollow: () => {
              followed.current = true;
            },
          }}
        >
          <FileContent
            key={file.path}
            file={file}
            incompleteFrontMatter={skill.problems.some(
              (code) =>
                code === "INVALID_FRONT_MATTER" ||
                code === "DESCRIPTION_MISSING",
            )}
          />
        </FileContext>
      </section>
    </div>
  );
}

function FilePicker({ skill, path }: { skill: SkillDto; path: string }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const toggleRef = useRef<HTMLButtonElement>(null);
  const needle = query.trim().toLocaleLowerCase();
  const found = skill.files.filter((file) =>
    file.path.toLocaleLowerCase().includes(needle),
  );
  return (
    <div className="min-w-0">
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-label={t`Files, showing ${path}`}
        className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input px-3 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <span className="truncate" title={path}>
          {path}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground",
            open && "rotate-180",
          )}
        />
      </button>
      <div className={cn("space-y-2 max-md:mt-2 md:block", !open && "hidden")}>
        {skill.files.length > SEARCH_ABOVE ? (
          <ListSearch
            value={query}
            onChange={setQuery}
            label={t`Search files`}
            placeholder={t`Search files`}
          />
        ) : null}
        <nav
          aria-label={t`Files`}
          className="max-h-96 overflow-y-auto p-0.5 md:max-h-[40rem]"
        >
          {found.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">
              <Trans>No matching files</Trans>
            </p>
          ) : (
            <FileTree
              key={needle === "" ? "all" : "found"}
              skill={skill}
              files={found}
              path={path}
              expand={
                needle !== "" || skill.files.length <= CLOSE_FOLDERS_ABOVE
              }
              onSelect={() => {
                setOpen(false);
                toggleRef.current?.focus();
              }}
            />
          )}
        </nav>
      </div>
    </div>
  );
}

const rowClass =
  "flex w-full min-w-0 items-center gap-1.5 rounded-sm px-2 py-1.5 text-start text-sm outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

function FileTree({
  skill,
  files,
  path,
  expand,
  onSelect,
  prefix = "",
  depth = 0,
}: {
  skill: SkillDto;
  files: SkillPageFile[];
  path: string;
  expand: boolean;
  onSelect: () => void;
  prefix?: string;
  depth?: number;
}) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const { first, folders, rest } = fileLevel(files, prefix);
  const style = { paddingInlineStart: 8 + depth * 18 };
  const fileRow = (file: SkillPageFile) => (
    <li key={file.path}>
      <FileLink
        skill={skill}
        path={file.path}
        current={file.path === path}
        title={file.path}
        style={style}
        className={cn(rowClass, file.path === path && "bg-accent font-medium")}
        onClick={onSelect}
      >
        <span aria-hidden className="size-3.5 shrink-0" />
        <FileIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="truncate">{file.path.slice(prefix.length)}</span>
      </FileLink>
    </li>
  );
  return (
    <ul>
      {first.map(fileRow)}
      {folders.map((name) => {
        const folder = `${prefix}${name}/`;
        const open = toggled[name] ?? (expand || path.startsWith(folder));
        const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
        return (
          <li key={folder}>
            <button
              type="button"
              title={folder}
              aria-expanded={open}
              style={style}
              className={rowClass}
              onClick={() => {
                setToggled((current) => ({ ...current, [name]: !open }));
              }}
            >
              <Chevron
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
              />
              <FolderIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="truncate">{name}</span>
            </button>
            {open ? (
              <FileTree
                skill={skill}
                files={files}
                path={path}
                expand={expand}
                onSelect={onSelect}
                prefix={folder}
                depth={depth + 1}
              />
            ) : null}
          </li>
        );
      })}
      {rest.map(fileRow)}
    </ul>
  );
}

function FileLink({
  skill,
  path,
  current = false,
  children,
  ...props
}: {
  skill: SkillDto;
  path: string;
  current?: boolean;
  children: ReactNode;
  title?: string;
  style?: { paddingInlineStart: number };
  className?: string;
  onClick?: (event: MouseEvent) => void;
}) {
  return (
    <Link
      {...props}
      to="/skills/$scope/$name"
      params={{ scope: skill.scope.slug, name: skill.name }}
      search={path === skill.files[0]?.path ? {} : { file: path }}
      activeOptions={{ exact: true }}
      aria-current={current ? "page" : undefined}
    >
      {children}
    </Link>
  );
}

function MarkdownFileLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const context = useContext(FileContext);
  if (context === null) return children;
  const path = resolveFilePath(context.skill.name, context.path, href);
  return path !== undefined &&
    context.skill.files.some((file) => file.path === path) ? (
    <FileLink
      skill={context.skill}
      path={path}
      className="font-medium wrap-anywhere underline"
      onClick={(event) => {
        if (
          path !== context.path &&
          !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        ) {
          context.onFollow();
        }
      }}
    >
      {children}
    </FileLink>
  ) : (
    children
  );
}

const markdownClass = cn(
  "[&>*]:my-0! [&_:is(h3,h4,h5,h6)]:mt-2! [&_:is(h3,h4,h5,h6)]:mb-0!",
  "[&_:is(ul,ol)]:list-outside [&_:is(ul,ol)]:ps-6 [&_li]:py-0.5",
  "[&_[data-streamdown=table-wrapper]]:border-0 [&_[data-streamdown=table-wrapper]]:p-0",
);

function FileContent({
  file,
  incompleteFrontMatter,
}: {
  file: SkillPageFile;
  incompleteFrontMatter: boolean;
}) {
  if (file.text === null) {
    return (
      <p className="text-sm text-muted-foreground">
        <BinaryFile file={file} />
      </p>
    );
  }
  if (file.text === "") {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>Empty file</Trans>
      </p>
    );
  }
  if (isTooLargeToFormat(file)) {
    return (
      <CodeBlock>
        <CodeBlockActions>
          <CodeBlockCopyButton value={file.text} />
        </CodeBlockActions>
        <CodeBlockContent>{file.text}</CodeBlockContent>
      </CodeBlock>
    );
  }
  const showSource = file.path === SKILL_FILE && incompleteFrontMatter;
  return isMarkdown(file.path) && !showSource ? (
    <ChatMarkdown
      text={
        file.path === SKILL_FILE ? withoutFrontMatter(file.text) : file.text
      }
      className={markdownClass}
      fileLink={MarkdownFileLink}
    />
  ) : (
    <HighlightedCode code={file.text} language={fileLanguage(file.path)} />
  );
}

function BinaryFile({ file }: { file: SkillPageFile }) {
  const { i18n } = useLingui();
  const size = new Intl.NumberFormat(i18n.locale, {
    style: "unit",
    unit: file.size >= 1024 ? "kilobyte" : "byte",
    maximumFractionDigits: 1,
  }).format(file.size >= 1024 ? file.size / 1024 : file.size);
  const type = fileMimeType(file.path);
  return type === undefined ? (
    <Trans>Binary file, {size}</Trans>
  ) : (
    <Trans>
      Binary file ({type}), {size}
    </Trans>
  );
}
