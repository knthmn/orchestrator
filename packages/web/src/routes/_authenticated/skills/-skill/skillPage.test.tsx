import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillDto } from "@/definitions/skill.defn";

mockElementSize();

const fake = vi.hoisted(() => ({
  client: {
    skills: {
      delete: vi.fn(),
      move: vi.fn(),
    },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
  },
  navigate: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params = {},
    search = {},
    activeOptions: _activeOptions,
    children,
    ...props
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    activeOptions?: unknown;
    children: ReactNode;
  }) => {
    const path = Object.entries(params).reduce(
      (value, [key, param]) => value.replace(`$${key}`, param),
      to,
    );
    const query = new URLSearchParams(search).toString();
    return (
      <a {...props} href={query === "" ? path : `${path}?${query}`}>
        {children}
      </a>
    );
  },
  useNavigate: () => fake.navigate,
}));

const { SkillPage, SkillPageStatus } = await import("./SkillPage");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  { id: ROOT_ID, slug: "general", name: "General" },
  { id: WEB_ID, slug: "web", name: "Web" },
].map((scope) => ({
  ...scope,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
}));

const skill: SkillDto = {
  id: "00000000-0000-4000-8000-0000000000d1",
  scope: {
    id: ROOT_ID,
    slug: "general",
    name: "General",
    color: "gray",
  },
  name: "deploy",
  description: "Deploy the web app.",
  problems: [],
  updatedAt: new Date(0),
  updatedBy: { type: "agent", id: "a", name: "Web Dev" },
  publishedAt: null,
  usedBy: [],
  files: [
    {
      path: "SKILL.md",
      encoding: "utf8",
      size: 10,
      text: "---\nname: deploy\n---\n\nRun [the script](run.sh), see [missing](gone.md), [docs](https://example.com/) or ![the logo](logo.png).\n",
    },
    {
      path: "run.sh",
      encoding: "utf8",
      size: 8,
      text: "echo hi\n",
    },
    {
      path: "logo.png",
      encoding: "base64",
      size: 2048,
      text: null,
    },
    {
      path: "data.bin",
      encoding: "base64",
      size: 12,
      text: null,
    },
  ],
};

function renderWithClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(children, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>{children}</ComponentTestingProvider>
      </QueryClientProvider>
    ),
  });
}

describe("SkillPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.scopes.list.mockResolvedValue({ scopes });
    fake.client.agents.list.mockResolvedValue({
      agents: [
        { id: "a", name: "Dev", scopeId: WEB_ID, archivedAt: new Date(0) },
        { id: "b", name: "Dev", scopeId: ROOT_ID, archivedAt: null },
      ],
    });
  });

  it("shows scope and relative edit facts", async () => {
    renderWithClient(<SkillPage skill={skill} />);
    expect(screen.getByText("Last edited")).toBeVisible();
    expect(
      await screen.findByRole("link", { name: /Dev\s*@\s*Web/ }),
    ).toBeVisible();
    expect(document.querySelector("time")).toHaveAttribute(
      "dateTime",
      skill.updatedAt.toISOString(),
    );
    expect(
      screen.queryByRole("button", { name: "Move to scope" }),
    ).not.toBeInTheDocument();
  });

  it("uses Person for an unnamed user", () => {
    renderWithClient(
      <SkillPage
        skill={{ ...skill, updatedBy: { type: "user", id: "u", name: "" } }}
      />,
    );
    expect(screen.getByText("by Person")).toBeVisible();
  });

  it("offers Retry when loading fails", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderWithClient(
      <SkillPageStatus failed onRetry={onRetry} isRetrying={false} />,
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("shows a loading skeleton", () => {
    renderWithClient(
      <SkillPageStatus failed={false} onRetry={() => {}} isRetrying={false} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading the skill");
  });

  it("opens on SKILL.md, without its front matter", () => {
    renderWithClient(<SkillPage skill={skill} />);
    const content = within(screen.getByRole("region", { name: "SKILL.md" }));
    expect(content.queryByText(/name: deploy/)).toBeNull();
    expect(
      within(screen.getByRole("navigation", { name: "Files" })).getByRole(
        "link",
        { name: "SKILL.md" },
      ),
    ).toHaveAttribute("aria-current", "page");
  });

  it("links from a skill to its own files, and not to missing ones", () => {
    renderWithClient(<SkillPage skill={skill} />);
    const content = within(screen.getByRole("region", { name: "SKILL.md" }));
    expect(content.getByRole("link", { name: "the script" })).toHaveAttribute(
      "href",
      "/skills/general/deploy?file=run.sh",
    );
    expect(content.getByRole("link", { name: "the logo" })).toHaveAttribute(
      "href",
      "/skills/general/deploy?file=logo.png",
    );
    expect(content.getByText(/missing/)).toBeVisible();
    expect(content.queryByRole("link", { name: "missing" })).toBeNull();
    expect(content.getByRole("link", { name: "docs" })).toHaveAttribute(
      "href",
      "https://example.com/",
    );
  });

  const withSkillFile = (
    text: string,
    problems: SkillDto["problems"] = [],
  ): SkillDto => ({
    ...skill,
    problems,
    files: skill.files.map((item) =>
      item.path === "SKILL.md" ? { ...item, text } : item,
    ),
  });

  it("opens links with the path of the skill in the machine", () => {
    renderWithClient(
      <SkillPage
        skill={withSkillFile(
          "[own](/skills/deploy/run.sh) and [other](/skills/release/run.sh)",
        )}
      />,
    );
    expect(screen.getByRole("link", { name: "own" })).toHaveAttribute(
      "href",
      "/skills/general/deploy?file=run.sh",
    );
    expect(screen.queryByRole("link", { name: "other" })).toBeNull();
  });

  it("shows a linked image as one link", () => {
    renderWithClient(
      <SkillPage skill={withSkillFile("[![the logo](logo.png)](run.sh)")} />,
    );
    const link = screen.getByRole("link", { name: "the logo" });
    expect(link).toHaveAttribute("href", "/skills/general/deploy?file=run.sh");
    expect(link.querySelector("a")).toBeNull();
  });

  it("shows the source of SKILL.md when its front matter is invalid", () => {
    renderWithClient(
      <SkillPage
        skill={withSkillFile(
          "---\nname: deploy\n---  \n\nHidden steps\n\n---\n\nEnd\n",
          ["INVALID_FRONT_MATTER"],
        )}
      />,
    );
    expect(screen.getByText("Hidden steps")).toBeVisible();
    expect(screen.getByText("name: deploy")).toBeVisible();
  });

  it("shows the source of SKILL.md when its first block has no description", () => {
    renderWithClient(
      <SkillPage
        skill={withSkillFile("---\n# Overview\nHidden steps\n---\nEnd\n", [
          "NAME_MISMATCH",
          "DESCRIPTION_MISSING",
        ])}
      />,
    );
    expect(screen.getByText("Hidden steps")).toBeVisible();
  });

  it("shows a file with many lines as one plain block", () => {
    const text = "a,b\n".repeat(5000);
    const view = renderWithClient(
      <SkillPage
        skill={{
          ...skill,
          files: [
            ...skill.files,
            { path: "data.csv", encoding: "utf8", size: text.length, text },
          ],
        }}
        file="data.csv"
      />,
    );
    expect(
      view.container.querySelectorAll("[data-slot=code-block-line]"),
    ).toHaveLength(0);
    expect(
      view.container.querySelector("[data-slot=code-block-code]")?.textContent,
    ).toBe(text);
  });

  it("moves the focus to a file opened from a link in the content", async () => {
    const user = userEvent.setup();
    const view = renderWithClient(<SkillPage skill={skill} />);
    await user.click(screen.getByRole("link", { name: "the script" }));
    view.rerender(<SkillPage skill={skill} file="run.sh" />);
    expect(screen.getByRole("region", { name: "run.sh" })).toHaveFocus();
  });

  it("shows the type and size of binary files", () => {
    const view = renderWithClient(<SkillPage skill={skill} file="logo.png" />);
    expect(screen.getByText("Binary file (image/png), 2 kB")).toBeVisible();
    view.rerender(<SkillPage skill={skill} file="data.bin" />);
    expect(screen.getByText("Binary file, 12 byte")).toBeVisible();
  });

  it("falls back to SKILL.md for an unknown file, and hides the tree for one file", () => {
    renderWithClient(
      <SkillPage
        skill={{ ...skill, files: skill.files.slice(0, 1) }}
        file="gone.md"
      />,
    );
    expect(screen.getByRole("region", { name: "SKILL.md" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Files" })).toBeNull();
  });

  it("searches the files of a large skill and keeps its folders closed", async () => {
    const user = userEvent.setup();
    const files = Array.from({ length: 25 }, (_, index) => ({
      path: `reports/region-${String(index)}.md`,
      encoding: "utf8" as const,
      size: 1,
      text: "x",
    }));
    renderWithClient(
      <SkillPage
        skill={{ ...skill, files: [...skill.files.slice(0, 1), ...files] }}
      />,
    );
    expect(screen.queryByRole("link", { name: "region-7.md" })).toBeNull();
    await user.type(screen.getByLabelText("Search files"), "region-7");
    expect(screen.getByRole("link", { name: "region-7.md" })).toBeVisible();
    await user.clear(screen.getByLabelText("Search files"));
    await user.click(screen.getByRole("button", { name: "reports" }));
    expect(screen.getByRole("link", { name: "region-24.md" })).toBeVisible();
  });

  it("keeps the open file in the URL when the tab changes", async () => {
    const user = userEvent.setup();
    renderWithClient(<SkillPage skill={skill} file="run.sh" />);
    await user.click(screen.getByRole("tab", { name: "Scopes" }));
    expect(fake.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { file: "run.sh", tab: "scopes" } }),
    );
  });

  it("deletes the skill after a confirmation", async () => {
    const user = userEvent.setup();
    fake.client.skills.delete.mockResolvedValue(undefined);
    renderWithClient(<SkillPage skill={skill} />);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete skill" }),
    );
    expect(fake.client.skills.delete).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Delete skill" });
    await user.click(buttons.at(-1) as HTMLElement);

    expect(fake.client.skills.delete).toHaveBeenCalledWith(
      { scope: "general", name: "deploy" },
      expect.anything(),
    );
    expect(fake.navigate).toHaveBeenCalledWith({ to: "/skills" });
  });

  it("moves the skill to another scope and opens it there", async () => {
    const user = userEvent.setup();
    const web = { id: WEB_ID, slug: "web", name: "Web" };
    fake.client.skills.move.mockResolvedValue({ ...skill, scope: web });
    renderWithClient(<SkillPage skill={skill} />);
    expect(screen.getByRole("link", { name: "General" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const open = await screen.findByRole("menuitem", { name: "Move to scope" });
    await waitFor(() => {
      expect(open).toBeEnabled();
    });
    await user.click(open);
    await chooseOption(user, screen.getByLabelText("Scope"), "Web");
    await user.click(screen.getByRole("button", { name: "Move skill" }));

    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith({
        to: "/skills/$scope/$name",
        params: { scope: "web", name: "deploy" },
        replace: true,
      });
    });
    expect(fake.client.skills.move.mock.calls[0]?.[0]).toEqual({
      scope: "general",
      name: "deploy",
      scopeId: WEB_ID,
    });
  });

  it("explains that the target scope has a skill with the same name", async () => {
    const user = userEvent.setup();
    fake.client.skills.move.mockRejectedValue(
      new ORPCError("SKILL_EXISTS", { status: 409, defined: true }),
    );
    renderWithClient(<SkillPage skill={skill} />);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const open = await screen.findByRole("menuitem", { name: "Move to scope" });
    await waitFor(() => {
      expect(open).toBeEnabled();
    });
    await user.click(open);
    await chooseOption(user, screen.getByLabelText("Scope"), "Web");
    await user.click(screen.getByRole("button", { name: "Move skill" }));

    expect(
      await screen.findByText(/That scope already has a skill with this name/),
    ).toBeVisible();
  });
});
