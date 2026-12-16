import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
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
    skills: { save: vi.fn(), delete: vi.fn(), create: vi.fn(), move: vi.fn() },
    scopes: { list: vi.fn() },
  },
  navigate: vi.fn(),
  blocker: {
    status: "idle",
    proceed: vi.fn(),
    reset: vi.fn(),
    shouldBlock: (): boolean => false,
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => fake.navigate,
  useBlocker: (options: { shouldBlockFn: () => boolean }) => {
    fake.blocker.shouldBlock = options.shouldBlockFn;
    return fake.blocker;
  },
}));

const { SkillPage, SkillPageStatus } = await import("./SkillPage");
const { CreateSkillDialog } = await import("./CreateSkillDialog");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
];

const skill: SkillDto = {
  id: "00000000-0000-4000-8000-0000000000d1",
  scope: {
    id: ROOT_ID,
    slug: "organization",
    name: "Organization",
    color: "gray",
  },
  name: "deploy",
  description: "Deploy the web app.",
  problems: [],
  updatedAt: new Date(0),
  updatedBy: { type: "agent", id: "a", name: "Web Dev" },
  files: [
    {
      path: "SKILL.md",
      encoding: "utf8",
      size: 10,
      text: "---\nname: deploy\n---\n",
    },
    { path: "run.sh", encoding: "utf8", size: 8, text: "echo hi\n" },
    { path: "logo.png", encoding: "base64", size: 2048, text: null },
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
    fake.blocker.status = "idle";
    fake.client.scopes.list.mockResolvedValue({ scopes });
  });

  it("shows scope and relative edit facts", () => {
    renderWithClient(<SkillPage skill={skill} />);
    expect(screen.getByText("Last edited")).toBeVisible();
    expect(screen.getByRole("link", { name: "Web Dev" })).toBeVisible();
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

  it("blocks leaving the page only with unsaved edits", async () => {
    const user = userEvent.setup();
    renderWithClient(<SkillPage skill={skill} />);
    expect(fake.blocker.shouldBlock()).toBe(false);

    await user.type(screen.getByLabelText("run.sh"), "x");

    expect(fake.blocker.shouldBlock()).toBe(true);
  });

  it("clears the dirty state when edits are reverted", async () => {
    const user = userEvent.setup();
    renderWithClient(<SkillPage skill={skill} />);
    const editor = screen.getByLabelText("run.sh");
    await user.type(editor, "x");
    await user.clear(editor);
    await user.type(editor, "echo hi\n");
    expect(fake.blocker.shouldBlock()).toBe(false);
  });

  it("asks before it discards unsaved edits", async () => {
    const user = userEvent.setup();
    fake.blocker.status = "blocked";
    renderWithClient(<SkillPage skill={skill} />);

    await user.click(
      screen.getByRole("button", { name: "Discard changes and leave" }),
    );

    expect(fake.blocker.proceed).toHaveBeenCalled();
  });

  it("saves only the edited text files", async () => {
    const user = userEvent.setup();
    fake.client.skills.save.mockResolvedValue(skill);
    renderWithClient(<SkillPage skill={skill} />);

    expect(screen.getByText("logo.png, 2 kB")).toBeVisible();
    const editor = screen.getByLabelText("SKILL.md");
    await user.clear(editor);
    await user.type(editor, "New text");
    await user.click(screen.getByRole("button", { name: "Save skill" }));

    expect(fake.client.skills.save).toHaveBeenCalledWith(
      {
        scope: "organization",
        name: "deploy",
        textFiles: { "SKILL.md": "New text" },
      },
      expect.anything(),
    );
  });

  it("preserves a revert to the old text while a save is pending", async () => {
    const user = userEvent.setup();
    const initial = {
      ...skill,
      files: skill.files.map((file) =>
        file.path === "run.sh" ? { ...file, text: "A" } : file,
      ),
    };
    const saved = {
      ...initial,
      files: initial.files.map((file) =>
        file.path === "run.sh" ? { ...file, text: "B" } : file,
      ),
    };
    let resolveSave: (value: SkillDto) => void = () => {};
    const pendingSave = new Promise<SkillDto>((resolve) => {
      resolveSave = resolve;
    });
    fake.client.skills.save.mockReturnValue(pendingSave);
    const view = renderWithClient(<SkillPage skill={initial} />);
    const editor = screen.getByLabelText("run.sh");
    await user.clear(editor);
    await user.type(editor, "B");
    await user.click(screen.getByRole("button", { name: "Save skill" }));
    await user.clear(editor);
    await user.type(editor, "A");
    await act(async () => {
      resolveSave(saved);
      await pendingSave;
    });
    view.rerender(<SkillPage skill={saved} />);
    expect(screen.getByLabelText("run.sh")).toHaveValue("A");
    expect(fake.blocker.shouldBlock()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save skill" }));
    expect(fake.client.skills.save.mock.calls.at(-1)?.[0]).toEqual({
      scope: "organization",
      name: "deploy",
      textFiles: { "run.sh": "A" },
    });
  });

  it("explains that a deleted skill cannot be saved", async () => {
    const user = userEvent.setup();
    fake.client.skills.save.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404, defined: true }),
    );
    renderWithClient(<SkillPage skill={skill} />);

    await user.type(screen.getByLabelText("run.sh"), "x");
    await user.click(screen.getByRole("button", { name: "Save skill" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An agent or a user deleted this skill.",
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
      { scope: "organization", name: "deploy" },
      expect.anything(),
    );
    expect(fake.navigate).toHaveBeenCalledWith({ to: "/skills" });
  });

  it("moves the skill to another scope and opens it there", async () => {
    const user = userEvent.setup();
    const web = { id: WEB_ID, slug: "web", name: "Web" };
    fake.client.skills.move.mockResolvedValue({ ...skill, scope: web });
    renderWithClient(<SkillPage skill={skill} />);
    expect(screen.getByRole("link", { name: "Organization" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const open = await screen.findByRole("menuitem", { name: "Move to scope" });
    await waitFor(() => {
      expect(open).toBeEnabled();
    });
    await user.click(open);
    await chooseOption(
      user,
      screen.getByLabelText("Scope"),
      "Web, Organization",
    );
    await user.click(screen.getByRole("button", { name: "Move skill" }));

    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith({
        to: "/skills/$scope/$name",
        params: { scope: "web", name: "deploy" },
        replace: true,
      });
    });
    expect(fake.client.skills.move.mock.calls[0]?.[0]).toEqual({
      scope: "organization",
      name: "deploy",
      scopeId: WEB_ID,
    });
  });

  it("warns that a move discards unsaved edits and does not block after it", async () => {
    const user = userEvent.setup();
    const web = { id: WEB_ID, slug: "web", name: "Web" };
    fake.client.skills.move.mockResolvedValue({ ...skill, scope: web });
    renderWithClient(<SkillPage skill={skill} />);
    await user.type(screen.getByLabelText("run.sh"), "x");

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const open = await screen.findByRole("menuitem", { name: "Move to scope" });
    await waitFor(() => {
      expect(open).toBeEnabled();
    });
    await user.click(open);
    expect(screen.getByText(/The move discards them/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Move skill" }),
    ).toHaveAccessibleDescription(/The move discards them/);
    await chooseOption(
      user,
      screen.getByLabelText("Scope"),
      "Web, Organization",
    );
    await user.click(screen.getByRole("button", { name: "Move skill" }));

    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalled();
    });
    expect(fake.blocker.shouldBlock()).toBe(false);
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
    await chooseOption(
      user,
      screen.getByLabelText("Scope"),
      "Web, Organization",
    );
    await user.click(screen.getByRole("button", { name: "Move skill" }));

    expect(
      await screen.findByText(/That scope already has a skill with this name/),
    ).toBeVisible();
  });
});

describe("CreateSkillDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("defaults to the supplied scope and searches scopes", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <CreateSkillDialog
        scopes={scopes}
        defaultScopeId={WEB_ID}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    expect(screen.getByLabelText("Scope")).toHaveTextContent("Web");
    await user.click(screen.getByLabelText("Scope"));
    await user.type(await screen.findByPlaceholderText("Search scopes"), "Web");
    expect(
      screen.getByRole("option", { name: "Web, Organization" }),
    ).toBeVisible();
    expect(screen.getByRole("option", { name: "Organization" })).toBeVisible();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("checks the name before it creates a skill", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <CreateSkillDialog
        scopes={scopes}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Bad Name");
    await user.type(screen.getByLabelText("Description"), "Use it.");
    await user.click(screen.getByRole("button", { name: "Create skill" }));

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(fake.client.skills.create).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("moves focus to the name when the name is taken", async () => {
    const user = userEvent.setup();
    fake.client.skills.create.mockRejectedValue(
      new ORPCError("SKILL_EXISTS", { status: 409, defined: true }),
    );
    renderWithClient(
      <CreateSkillDialog
        scopes={scopes}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "deploy");
    await user.type(screen.getByLabelText("Description"), "Use it.");
    await user.click(screen.getByRole("button", { name: "Create skill" }));

    expect(
      await screen.findByText(
        "This scope already has a skill with this name. Choose another name.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("creates the skill in the chosen scope, the root by default", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    fake.client.skills.create.mockResolvedValue(skill);
    renderWithClient(
      <CreateSkillDialog
        scopes={scopes}
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );

    expect(screen.getByLabelText("Scope")).toHaveTextContent("Organization");
    await chooseOption(
      user,
      screen.getByLabelText("Scope"),
      "Web, Organization",
    );
    await user.type(screen.getByLabelText("Name"), "deploy");
    await user.type(screen.getByLabelText("Description"), "Use it.");
    await user.click(screen.getByRole("button", { name: "Create skill" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith(skill);
    });
    expect(fake.client.skills.create.mock.calls[0]?.[0]).toEqual({
      scopeId: WEB_ID,
      name: "deploy",
      description: "Use it.",
    });
  });
});
