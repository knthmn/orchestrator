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
      save: vi.fn(),
      delete: vi.fn(),
      move: vi.fn(),
      publish: vi.fn(),
      unpublish: vi.fn(),
      enable: vi.fn(),
      disable: vi.fn(),
    },
    scopes: { list: vi.fn() },
  },
  navigate: vi.fn(),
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
  useBlocker: () => ({ status: "idle", proceed: vi.fn(), reset: vi.fn() }),
}));

const { SkillPage } = await import("./SkillPage");

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const release = scope("00000000-0000-4000-8000-000000000001", "Release");
const web = scope("00000000-0000-4000-8000-000000000002", "Web");
const billing = scope("00000000-0000-4000-8000-000000000003", "Billing");
const scopes = [release, web, billing];
const ref = (s: ScopeDto) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  color: s.color,
});

const skill: SkillDto = {
  id: "00000000-0000-4000-8000-0000000000d1",
  scope: ref(release),
  name: "checklist",
  description: "Release checklist.",
  problems: [],
  updatedAt: new Date(0),
  updatedBy: null,
  publishedAt: null,
  usedBy: [],
  files: [
    {
      path: "SKILL.md",
      encoding: "utf8",
      size: 10,
      text: "---\nname: checklist\n---\n",
    },
  ],
};

const published: SkillDto = {
  ...skill,
  publishedAt: new Date(0),
  usedBy: [{ scope: ref(web), enabledAt: new Date(0), enabledBy: null }],
};

function renderPage(value: SkillDto) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<SkillPage skill={value} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>{children}</ComponentTestingProvider>
      </QueryClientProvider>
    ),
  });
}

async function openMenuItem(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

describe("global skills on the skill page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.scopes.list.mockResolvedValue({ scopes });
  });

  it("publishes a local skill after a confirmation, without a Used by section", async () => {
    const user = userEvent.setup();
    fake.client.skills.publish.mockResolvedValue(published);
    renderPage(skill);
    expect(screen.queryByRole("heading", { name: /Used by/ })).toBeNull();
    expect(screen.queryByText(/can edit the skill/)).toBeNull();

    await openMenuItem(user, "Publish");
    expect(screen.getByText(/No scope uses it until/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Publish" }));

    await waitFor(() => {
      expect(fake.client.skills.publish).toHaveBeenCalled();
    });
    expect(fake.client.skills.publish.mock.calls[0]?.[0]).toEqual({
      scope: "release",
      name: "checklist",
    });
  });

  it("lists the scopes that lose the skill when it is unpublished", async () => {
    const user = userEvent.setup();
    fake.client.skills.unpublish.mockResolvedValue(skill);
    renderPage(published);

    await openMenuItem(user, "Unpublish");
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/These scopes lose it/)).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "Web" })).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Unpublish" }));

    await waitFor(() => {
      expect(fake.client.skills.unpublish).toHaveBeenCalled();
    });
  });

  it("offers only scopes that neither own nor use the skill, with no default", async () => {
    const user = userEvent.setup();
    fake.client.skills.enable.mockResolvedValue(published);
    renderPage(published);

    const enable = screen.getByRole("button", { name: "Enable for scope" });
    await waitFor(() => {
      expect(enable).toBeEnabled();
    });
    await user.click(enable);
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(screen.getByText("Select a scope.")).toBeVisible();
    expect(screen.getByLabelText("Scope")).toHaveFocus();
    expect(fake.client.skills.enable).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText("Scope"));
    expect(
      (await screen.findAllByRole("option")).map(
        (option) => option.textContent,
      ),
    ).toEqual(["Billing"]);
    await user.click(screen.getByRole("option", { name: "Billing" }));
    await user.click(screen.getByRole("button", { name: "Enable" }));

    await waitFor(() => {
      expect(fake.client.skills.enable).toHaveBeenCalled();
    });
    expect(fake.client.skills.enable.mock.calls[0]?.[0]).toEqual({
      scope: "release",
      name: "checklist",
      scopeId: billing.id,
    });
  });

  it("shows a name clash at the scope field with a link to the clashing skill", async () => {
    const user = userEvent.setup();
    fake.client.skills.enable.mockRejectedValue(
      new ORPCError("SKILL_NAME_TAKEN", {
        status: 409,
        defined: true,
        data: { scope: "billing", name: "checklist" },
      }),
    );
    renderPage(published);

    const enable = screen.getByRole("button", { name: "Enable for scope" });
    await waitFor(() => {
      expect(enable).toBeEnabled();
    });
    await user.click(enable);
    await chooseOption(user, screen.getByLabelText("Scope"), "Billing");
    await user.click(screen.getByRole("button", { name: "Enable" }));

    expect(
      await screen.findByText(/Billing already has a skill named checklist/),
    ).toBeVisible();
    expect(screen.getByLabelText("Scope")).toHaveAccessibleDescription(
      /already has a skill/,
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Scope")).toHaveFocus();
    });
    expect(screen.getByRole("link", { name: "Open it" })).toBeVisible();
  });

  it("disables the skill for a scope that uses it", async () => {
    const user = userEvent.setup();
    fake.client.skills.disable.mockResolvedValue({ ...published, usedBy: [] });
    renderPage(published);

    await user.click(screen.getByRole("button", { name: "Disable for Web" }));

    await waitFor(() => {
      expect(fake.client.skills.disable).toHaveBeenCalled();
    });
    expect(fake.client.skills.disable.mock.calls[0]?.[0]).toEqual({
      scope: "release",
      name: "checklist",
      scopeId: web.id,
    });
  });

  it("names the scopes that use the skill before it is deleted", async () => {
    const user = userEvent.setup();
    renderPage(published);

    await openMenuItem(user, "Delete skill");
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/and of these scopes/)).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "Web" })).toBeVisible();
  });
});
