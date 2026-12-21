import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

const fake = vi.hoisted(() => ({
  mobile: false,
  client: {
    modelConnections: {
      list: vi.fn(),
      quotas: vi.fn(),
      refreshCatalog: vi.fn(),
      saveEndpoint: vi.fn(),
      saveProviderKey: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      test: vi.fn(),
      testEndpoint: vi.fn(),
      listEndpointModels: vi.fn(),
      signIn: vi.fn(),
      answerSignIn: vi.fn(),
    },
    modelPools: {
      makeDefault: vi.fn(),
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    to,
    children,
  }: {
    to: string;
    children: import("react").ReactNode;
  }) => <a href={to}>{children}</a>,
}));

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => fake.mobile }));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { ModelSettingsPage } = await import("../models");
function TestPage() {
  const [search, setSearch] = useState<
    ComponentProps<typeof ModelSettingsPage>["search"]
  >({});
  return <ModelSettingsPage search={search} onSearch={setSearch} />;
}
async function findRow(name: string) {
  const row = (await screen.findByText(name, { exact: true })).closest("li");
  if (!(row instanceof HTMLElement)) throw new Error(`Missing row ${name}`);
  return row;
}

function fact(row: HTMLElement, label: string) {
  const definition = within(row).getByText(label, {
    selector: "dt",
  }).nextElementSibling;
  if (!(definition instanceof HTMLElement) || definition.tagName !== "DD")
    throw new Error(`Missing ${label} value`);
  return definition;
}

function catalogStatus(row: HTMLElement) {
  return within(fact(row, "Catalog")).getByText(
    /^(Claude Code CLI|pi catalog),/,
  );
}

function text(element: Element | null) {
  return element?.textContent.replace(/\s+/g, " ").trim();
}

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

const api = fake.client.modelConnections;

function connection(
  overrides: Partial<ModelConnectionDto> &
    Pick<ModelConnectionDto, "id" | "kind" | "name">,
): ModelConnectionDto {
  return {
    capacityWeight: 1,
    status: "keyStored",
    credential: "apiKey",
    endpoint: null,
    models: [],
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <TestPage />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...rendered, queryClient };
}

beforeEach(() => {
  fake.mobile = false;
  for (const mock of Object.values(api)) mock.mockReset();
  fake.client.modelPools.list.mockResolvedValue({ pools: [] });
  api.list.mockResolvedValue({
    connections: [],
    claudeCode: { found: false, version: null },
  });
  api.quotas.mockResolvedValue({ quotas: [] });
});

describe("Model providers page", () => {
  it("refreshes only on request, retains the successful check on failure and retries without showing raw errors", async () => {
    const user = userEvent.setup();
    const checkedAt = hoursAgo(4);
    const cached = connection({
      id: "conn-work00000000",
      kind: "anthropic",
      name: "Work",
      catalog: {
        source: "claude",
        checkedAt,
        version: null,
        incomplete: ["preview"],
        retained: ["former"],
        empty: false,
        error: null,
      },
    });
    const list = {
      connections: [cached],
      claudeCode: { found: true, version: "2" },
    };
    api.list.mockResolvedValue(list);
    const gate = Promise.withResolvers<never>();
    api.refreshCatalog.mockReturnValueOnce(gate.promise).mockResolvedValueOnce({
      ...list,
      connections: [
        {
          ...cached,
          catalog: { ...cached.catalog, empty: true, incomplete: [] },
        },
      ],
    });
    renderPage();
    const row = await findRow("Work");
    expect(text(catalogStatus(row))).toBe("Claude Code CLI, refreshed 4h ago");
    expect(row).toHaveTextContent("Metadata incomplete");
    expect(row).toHaveTextContent("preview");
    expect(row).toHaveTextContent("Retained for existing selections");
    expect(row).toHaveTextContent("former");
    expect(api.refreshCatalog).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Actions for Work" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Refresh models" }),
    );
    expect(await screen.findByText("Refreshing")).toBeVisible();
    expect(api.refreshCatalog).toHaveBeenCalledWith(
      { id: cached.id },
      expect.anything(),
    );
    gate.reject(new Error("private response body"));
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent("Model refresh failed");
    expect(screen.queryByText(/private response body/)).not.toBeInTheDocument();
    expect(text(catalogStatus(row))).toBe(
      "Claude Code CLI, last successful refresh 4h ago",
    );
    expect(catalogStatus(row).querySelector("time")).toHaveAttribute(
      "datetime",
      checkedAt,
    );
    await user.click(
      within(failure).getByRole("button", {
        name: "Retry model refresh for Work",
      }),
    );
    expect(
      await screen.findByText("The source returned no models."),
    ).toBeVisible();
    expect(within(row).getByRole("status")).toHaveTextContent(
      "Refreshed models for Work",
    );
    expect(
      catalogStatus(row).querySelector("time")?.closest('[role="status"]'),
    ).toBeNull();
    expect(row).not.toHaveTextContent("preview");
    expect(text(catalogStatus(row))).toBe("Claude Code CLI, refreshed 4h ago");
    expect(screen.queryByText("Refreshing")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["signIn", "Sign in to refresh Claude Code models."],
    ["missingCli", "Install Claude Code on the server to refresh models."],
    ["unsupported", "Refresh not supported."],
  ] as const)(
    "explains %s discovery failures returned in the catalog",
    async (error, text) => {
      api.list.mockResolvedValue({
        connections: [
          connection({
            id: "conn-work00000000",
            name: "Subscription",
            kind: "anthropic",
            catalog: {
              source: "claude",
              checkedAt: null,
              version: null,
              incomplete: [],
              retained: [],
              empty: false,
              error,
            },
          }),
        ],
        claudeCode: { found: true, version: "2" },
      });
      renderPage();
      expect(await screen.findByText(text)).toBeVisible();
      const retry = screen.queryByRole("button", {
        name: "Retry model refresh for Subscription",
      });
      if (error === "unsupported") expect(retry).toBeNull();
      else expect(retry).toBeEnabled();
    },
  );

  it.each([
    ["pi", "google"],
    ["claude", "anthropic"],
  ] as const)(
    "uses the refreshed %s catalog in the pool picker",
    async (source, kind) => {
      const user = userEvent.setup();
      const catalog = {
        source,
        checkedAt: null,
        version: null,
        empty: false,
        error: null,
        retained: [],
        incomplete: [],
      };
      const initial = connection({
        id: "conn-work00000000",
        name: "Example",
        kind,
        catalog,
      });
      const list = {
        connections: [initial],
        claudeCode: { found: true, version: "2" },
      };
      api.list.mockResolvedValue(list);
      api.refreshCatalog.mockResolvedValue({
        ...list,
        connections: [
          {
            ...initial,
            catalog: { ...catalog, checkedAt: hoursAgo(4) },
            models: [
              {
                id: "model-example",
                name: "New example model",
                thinkingLevels: ["off"],
              },
            ],
          },
        ],
      });
      renderPage();
      await user.click(
        await screen.findByRole("button", { name: "Actions for Example" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Refresh models" }),
      );
      const row = await findRow("Example");
      await waitFor(() => {
        expect(text(catalogStatus(row))).toBe(
          source === "pi"
            ? "pi catalog, refreshed 4h ago (includes bundled models)"
            : "Claude Code CLI, refreshed 4h ago",
        );
      });
      await user.click(screen.getByRole("tab", { name: /Model pools/ }));
      await user.click(screen.getByRole("button", { name: "New pool" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(
        within(dialog).getByRole("button", { name: "Add model" }),
      );
      expect(within(dialog).getByLabelText("Model 1")).toHaveTextContent(
        "New example model",
      );
    },
  );

  it("offers public catalog refresh without credentials but not for manual endpoints", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-work00000000",
          name: "Public",
          kind: "google",
          status: "authenticationRequired",
          credential: null,
          catalog: {
            source: "pi",
            checkedAt: null,
            version: null,
            empty: false,
            error: null,
            retained: [],
            incomplete: [],
          },
        }),
        connection({
          id: "conn-local0000000",
          name: "Manual",
          kind: "endpoint",
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();
    expect(text(catalogStatus(await findRow("Public")))).toBe(
      "pi catalog, bundled models only",
    );
    expect(
      within(await findRow("Manual")).queryByText("Catalog", {
        selector: "dt",
      }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Actions for Public" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Refresh models" }),
    ).toBeEnabled();
    await user.keyboard("{Escape}");
    await user.click(
      screen.getByRole("button", { name: "Actions for Manual" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Refresh models" }),
    ).not.toBeInTheDocument();
  });

  it("shows capacity weights locale-formatted and keeps extreme values readable", async () => {
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-work00000000",
          kind: "anthropic",
          name: "Weighted",
          capacityWeight: 1234.5,
        }),
        connection({
          id: "conn-tiny00000000",
          kind: "anthropic-api",
          name: "Tiny",
          capacityWeight: 1e-100,
        }),
        connection({
          id: "conn-large0000000",
          kind: "anthropic-api",
          name: "Large",
          capacityWeight: 1e100,
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();
    for (const [name, weight] of [
      ["Weighted", "1,234.5"],
      ["Tiny", "1E-100"],
      ["Large", "1E100"],
    ] as const) {
      expect(text(fact(await findRow(name), "Capacity weight"))).toBe(weight);
    }
  });

  it("shows skeletons while connections load", () => {
    api.list.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Loading connections…")).toBeInTheDocument();
    expect(
      screen.queryByText("No provider is connected."),
    ).not.toBeInTheDocument();
  });

  it("retries a failed connection request", async () => {
    const user = userEvent.setup();
    api.list.mockRejectedValueOnce(new Error("Unavailable"));
    renderPage();
    const error = await screen.findByText(
      "The connections could not be loaded.",
    );
    const state = error.closest('[role="alert"]');
    if (state === null) throw new Error("Missing error state");
    await user.click(
      within(state as HTMLElement).getByRole("button", { name: "Retry" }),
    );
    expect(
      await screen.findByText("No provider is connected."),
    ).toBeInTheDocument();
  });

  it("retains cached connections and their controls after a refetch fails", async () => {
    const user = userEvent.setup();
    const cached = connection({
      id: "conn-cached000000",
      kind: "google",
      name: "Cached key",
      status: "credentialUnreadable",
    });
    api.list.mockResolvedValue({
      connections: [cached],
      claudeCode: { found: true, version: "2" },
    });
    const { queryClient } = renderPage();
    await screen.findByText("Cached key");
    api.list.mockRejectedValueOnce(new Error("Refresh unavailable"));

    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: orpc.modelConnections.list.queryKey(),
        exact: true,
      });
    });

    const error = await screen.findByText(
      "The connections could not be refreshed.",
    );
    expect(screen.getByText("Cached key")).toBeVisible();
    expect(
      screen.queryByText("The connections could not be loaded."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add connection" }),
    ).toBeEnabled();
    await user.click(
      screen.getByRole("button", { name: "Reconnect Cached key" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Cached key");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    api.list.mockResolvedValue({
      connections: [{ ...cached, name: "Updated key" }],
      claudeCode: { found: true, version: "2" },
    });
    const state = error.closest('[role="alert"]');
    if (!(state instanceof HTMLElement))
      throw new Error("Missing refresh error");
    await user.click(within(state).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Updated key")).toBeVisible();
    await waitFor(() => {
      expect(
        screen.queryByText("The connections could not be refreshed."),
      ).not.toBeInTheDocument();
    });
  });

  it("groups every supplier in the add menu", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Add connection" }),
    );
    const menu = await screen.findByRole("menu");
    for (const name of [
      "Anthropic subscription",
      "ChatGPT subscription",
      "OpenAI Codex",
      "GitHub Copilot",
      "Kimi Code",
      "OpenCode Go",
      "Anthropic API key",
      "Google Gemini API key",
      "OpenAI-compatible endpoint",
    ]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    for (const name of [
      "MiniMax",
      "Z.AI",
      "Qwen Token Plan",
      "Xiaomi MiMo Token Plan",
    ]) {
      expect(within(menu).getByRole("menuitem", { name })).toHaveAttribute(
        "aria-haspopup",
        "menu",
      );
    }
    expect(within(menu).getByText("Subscriptions")).toBeInTheDocument();
    expect(within(menu).getByText("Coding plans")).toBeInTheDocument();
    expect(within(menu).getByText("API keys")).toBeInTheDocument();
  });

  it("opens supplier variants on desktop hover", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(
      await screen.findByRole("button", { name: "Add connection" }),
    );
    const qwen = await screen.findByRole("menuitem", {
      name: "Qwen Token Plan",
    });
    await user.hover(qwen);
    await screen.findByRole("menu", { name: "Qwen Token Plan" });
    expect(qwen).toHaveAttribute("aria-expanded", "true");
    const sibling = screen.getByRole("menuitem", {
      name: "Xiaomi MiMo Token Plan",
    });
    await user.hover(sibling);
    await screen.findByRole("menu", {
      name: "Xiaomi MiMo Token Plan",
    });
    expect(qwen).toHaveAttribute("aria-expanded", "false");
    expect(sibling).toHaveAttribute("aria-expanded", "true");
  });

  it("supports mobile keyboard dismissal and resets the active supplier", async () => {
    fake.mobile = true;
    const user = userEvent.setup();
    renderPage();
    const add = await screen.findByRole("button", { name: "Add connection" });
    await user.click(add);
    const qwen = await screen.findByRole("menuitem", {
      name: "Qwen Token Plan",
    });
    await user.click(qwen);
    await waitFor(() => {
      expect(qwen).toHaveAttribute("aria-expanded", "true");
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(qwen).toHaveAttribute("aria-expanded", "false");
    });
    await waitFor(() => {
      expect(add).toHaveAttribute("aria-expanded", "true");
    });
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(qwen).toHaveAttribute("aria-expanded", "true");
    });
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => {
      expect(add).toHaveAttribute("aria-expanded", "false");
    });
    await user.click(add);
    expect(
      await screen.findByRole("menuitem", {
        name: "Qwen Token Plan",
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the key dialog for a regional variant", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Add connection" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "MiniMax" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "China" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Connect MiniMax coding plan (China)",
    });
    expect(within(dialog).getByLabelText("API key")).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();
  });

  it("opens the sign-in dialog for ChatGPT without the Claude warning", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Add connection" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "ChatGPT subscription" }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Connect ChatGPT subscription",
    });
    expect(
      within(dialog).getByRole("button", { name: "Sign in" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Claude Code/)).not.toBeInTheDocument();
  });

  it("labels each connection with its supplier and status", async () => {
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-qwen00000000",
          kind: "qwen-token-plan-individual",
          name: "Qwen",
          capacityWeight: 5,
        }),
        connection({
          id: "conn-kimi00000000",
          kind: "kimi-coding",
          name: "Kimi",
          capacityWeight: 1,
          status: "authenticationRequired",
          credential: null,
        }),
        connection({
          id: "conn-gemini000000",
          kind: "google",
          name: "Gemini",
          capacityWeight: 1,
          status: "credentialUnreadable",
        }),
        connection({
          id: "conn-copilot00000",
          kind: "github-copilot",
          name: "Copilot",
          capacityWeight: 1,
          status: "signedIn",
          credential: "oauth",
        }),
        connection({
          id: "conn-nokey0000000",
          kind: "anthropic-api",
          name: "Spare",
          status: "noKey",
          credential: null,
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();

    for (const [name, kind, status] of [
      ["Qwen", "Qwen Token Plan (individual)", null],
      ["Kimi", "Kimi Code", "Sign in or enter an API key"],
      ["Gemini", "Google Gemini API key", "Enter the API key again"],
      ["Copilot", "GitHub Copilot", null],
      ["Spare", "Anthropic API key", null],
    ] as const) {
      const row = await findRow(name);
      expect(row).toHaveTextContent(kind);
      if (status !== null) expect(row).toHaveTextContent(status);
    }
    for (const routine of ["API key stored", "Signed in", "No API key"]) {
      expect(screen.queryByText(routine)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /^Details for/ })).toBeNull();
    expect(text(fact(await findRow("Qwen"), "Capacity weight"))).toBe("5");
    expect(
      screen.queryByText(/Claude Code is not installed/),
    ).not.toBeInTheDocument();
  });

  it("uses the stored auth method and supported methods for credential recovery", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-kimioauth000",
          kind: "kimi-coding",
          name: "Kimi sign-in",
          capacityWeight: 1,
          status: "credentialUnreadable",
          credential: "oauth",
        }),
        connection({
          id: "conn-kimikey00000",
          kind: "kimi-coding",
          name: "Kimi key",
          capacityWeight: 1,
          status: "credentialUnreadable",
          credential: "apiKey",
        }),
        connection({
          id: "conn-google00000",
          kind: "google",
          name: "Wrong credential",
          capacityWeight: 1,
          status: "credentialUnreadable",
          credential: "oauth",
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();

    expect(await screen.findByText("Sign in again")).toBeInTheDocument();
    expect(screen.getAllByText("Enter the API key again")).toHaveLength(2);
    await user.click(
      screen.getByRole("button", { name: "Actions for Kimi sign-in" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(
      screen.getByRole("radio", { name: "Sign in with Kimi" }),
    ).toBeChecked();
  });

  it("warns about Claude Code only for Anthropic subscriptions", async () => {
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-work00000000",
          kind: "anthropic",
          name: "Work",
          capacityWeight: 1,
          status: "signedIn",
          credential: "oauth",
        }),
        connection({
          id: "conn-api000000000",
          kind: "anthropic-api",
          name: "API",
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();

    expect(
      await screen.findByText(/Claude Code is not installed/),
    ).toBeInTheDocument();
  });

  it("opens credential recovery directly from a connection row", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-recover00000",
          kind: "google",
          name: "Research key",
          status: "credentialUnreadable",
        }),
      ],
      claudeCode: { found: true, version: "2" },
    });
    renderPage();
    await user.click(
      await screen.findByRole("button", { name: "Reconnect Research key" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("API key")).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeVisible();
  });

  it("edits a key connection in the key dialog", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-api000000000",
          kind: "anthropic-api",
          name: "API",
        }),
      ],
      claudeCode: { found: true, version: "2.1.309" },
    });
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Actions for API" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Anthropic API key",
    });
    expect(within(dialog).getByLabelText("Name")).toHaveValue("API");
    expect(within(dialog).getByLabelText("API key")).toHaveValue("");
  });

  it("shows each quota window with its reset and links to its history in Monitoring", async () => {
    const now = Date.now();
    const list = {
      connections: [
        connection({
          id: "conn-work00000000",
          kind: "anthropic",
          name: "Claude Max",
          catalog: {
            source: "claude",
            checkedAt: null,
            version: null,
            empty: false,
            error: null,
            retained: [],
            incomplete: [],
          },
          capacityWeight: 1,
          status: "signedIn",
          credential: "oauth",
        }),
        connection({
          id: "conn-api000000000",
          kind: "anthropic-api",
          name: "Anthropic API",
        }),
        connection({
          id: "conn-code00000000",
          kind: "openai-codex",
          name: "Engineering",
          status: "signedIn",
          credential: "oauth",
        }),
      ],
      claudeCode: { found: true, version: "2.1.341" },
    };
    api.list.mockResolvedValue(list);
    api.refreshCatalog.mockResolvedValue({
      ...list,
      connections: list.connections.map((item) =>
        item.catalog === undefined
          ? item
          : {
              ...item,
              catalog: {
                ...item.catalog,
                checkedAt: new Date(now).toISOString(),
              },
            },
      ),
    });
    api.quotas.mockResolvedValue({
      quotas: [
        {
          connectionId: "conn-work00000000",
          windows: [
            {
              id: "5h",
              used: 0.23,
              durationMs: 5 * 3_600_000,
              resetsAt: new Date(now + 2 * 3_600_000).toISOString(),
              status: "ok",
            },
            {
              id: "7d:opus",
              used: 0.95,
              durationMs: 7 * 86_400_000,
              resetsAt: new Date(now + 3 * 86_400_000).toISOString(),
              status: "warning",
            },
          ],
          extraUsage: { enabled: false, used: null, limit: null },
          observedAt: new Date(now - 120_000).toISOString(),
        },
        {
          connectionId: "conn-code00000000",
          windows: [
            {
              id: "5h",
              used: 0.1,
              durationMs: 5 * 3_600_000,
              resetsAt: null,
              status: "ok",
            },
          ],
          extraUsage: null,
          observedAt: new Date(now - 120_000).toISOString(),
        },
      ],
    });

    renderPage();

    const row = await findRow("Claude Max");
    const quota = await within(row).findByRole("list", { name: "Quota" });
    const rows = within(quota).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("5-hour");
    expect(rows[0]).toHaveTextContent("23%");
    expect(rows[0]).toHaveTextContent("Resets in 2h");
    expect(quota).not.toHaveTextContent("On pace");
    expect(quota).not.toHaveTextContent("Runs out");
    expect(within(quota).queryByRole("button", { name: /history/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Plan history" })).toHaveAttribute(
      "href",
      "/monitoring/plans",
    );
    expect(api.refreshCatalog).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Claude Max" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Refresh models" }),
    );
    await waitFor(() => {
      expect(text(catalogStatus(row))).toBe(
        "Claude Code CLI, refreshed just now",
      );
    });
    expect(rows[1]).toHaveTextContent("Weekly, Opus");
    expect(rows[1]).toHaveTextContent("95%");
    expect(within(quota).getAllByRole("meter")).toHaveLength(2);
    const extra = within(row).getByText("Extra usage");
    expect(quota.parentElement).toContainElement(extra);
    expect(text(extra.parentElement)).toBe("Extra usage Off");
    const updated = within(row).getByText("Updated");
    expect(updated).toHaveClass("sr-only");
    expect(text(updated.parentElement)).toBe("Updated 2m ago");
    const keyRow = await findRow("Anthropic API");
    expect(within(keyRow).queryByRole("list", { name: "Quota" })).toBeNull();
    const codex = await findRow("Engineering");
    expect(within(codex).getByRole("list", { name: "Quota" })).toBeVisible();
    expect(codex).not.toHaveTextContent("Extra usage");
    expect(codex).not.toHaveTextContent("Off");
  });

  it("keeps paging and provider searches on Connections and warns only about the actual default", async () => {
    const user = userEvent.setup();
    const connections = Array.from({ length: 40 }, (_, index) =>
      connection({
        id: `conn-${String(index).padStart(12, "0")}`,
        name: `Account ${String(index)}`,
        kind: index === 39 ? "google" : "anthropic-api",
      }),
    );
    api.list.mockResolvedValue({
      connections,
      claudeCode: { found: true, version: "2" },
    });
    const pools = [
      {
        id: "first",
        name: "General",
        isDefault: true,
        available: true,
        agentCount: 2,
        entries: [],
      },
      {
        id: "second",
        name: "Default",
        isDefault: false,
        available: false,
        agentCount: 0,
        entries: [],
      },
    ];
    fake.client.modelPools.list.mockResolvedValue({ pools });
    const { queryClient } = renderPage();
    const search = await screen.findByRole("searchbox");
    const tab = screen.getByRole("tab", { name: /Model pools/ });
    expect(tab).not.toHaveAccessibleDescription("Default pool unavailable");
    expect(screen.queryByText("New pool")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Account 5")).toBeVisible();
    await user.type(search, "GEMINI");
    expect(screen.getByText("Account 39")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await user.click(tab);
    expect(screen.queryByText("Add connection")).toBeNull();
    expect(screen.getByText("New pool")).toBeEnabled();
    await user.click(screen.getByRole("tab", { name: /Connections/ }));
    expect(screen.getByRole("searchbox")).toHaveValue("GEMINI");
    act(() => {
      queryClient.setQueryData(orpc.modelPools.list.queryKey(), {
        pools: pools.map((pool) => ({ ...pool, available: false })),
      });
    });
    await waitFor(() => {
      expect(tab).toHaveAccessibleDescription("Default pool unavailable");
    });
  });

  it("keeps a cached reading when refreshing fails and never treats missing quota as zero", async () => {
    const account = connection({
      id: "conn-123456789012",
      kind: "anthropic",
      name: "Team",
    });
    api.list.mockResolvedValue({
      connections: [account],
      claudeCode: { found: true, version: "2" },
    });
    api.quotas.mockResolvedValue({
      quotas: [
        {
          connectionId: account.id,
          windows: [
            {
              id: "5h",
              used: null,
              durationMs: 18000000,
              status: null,
              resetsAt: null,
            },
          ],
          observedAt: new Date(Date.now() - 120000).toISOString(),
          extraUsage: { enabled: true, used: 1, limit: 5 },
        },
      ],
    });
    const { queryClient } = renderPage();
    expect(await screen.findByText("Quota unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).toBeNull();
    const extra = screen.getByText("Extra usage");
    expect(
      within(await findRow("Team")).getByRole("list", { name: "Quota" })
        .parentElement,
    ).toContainElement(extra);
    expect(text(extra.parentElement)).toBe("Extra usage $1.00 of $5.00");
    api.quotas.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: orpc.modelConnections.quotas.queryKey(),
      });
    });
    expect(
      await screen.findByText("The quotas could not be loaded."),
    ).toBeVisible();
    expect(screen.getByText("2m ago")).toBeVisible();
    expect(screen.getByText("$1.00 of $5.00")).toBeVisible();
  });
});
