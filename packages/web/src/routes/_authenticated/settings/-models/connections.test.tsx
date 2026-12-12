import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";

const fake = vi.hoisted(() => ({
  client: {
    modelConnections: {
      list: vi.fn(),
      quotas: vi.fn(),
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
    modelPools: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { Route } = await import("../models");
const ModelSettingsPage = Route.options.component as ComponentType;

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
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ModelSettingsPage />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  fake.client.modelPools.list.mockResolvedValue({ pools: [] });
  api.list.mockResolvedValue({
    connections: [],
    claudeCode: { found: false, version: null },
  });
  api.quotas.mockResolvedValue({ quotas: [] });
});

describe("Model providers page", () => {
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

  it("shows connection capacity as a quiet label and locale-formatted value", async () => {
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-work00000000",
          kind: "anthropic",
          name: "Weighted",
          capacityWeight: 1234.5,
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();
    expect(await screen.findByText("Capacity weight 1,234.5")).toHaveClass(
      "text-muted-foreground",
    );
  });

  it("keeps extreme positive capacity weights readable", async () => {
    api.list.mockResolvedValue({
      connections: [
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
    expect(
      await screen.findByText("Capacity weight 1E-100"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Capacity weight 1E100"),
    ).toBeInTheDocument();
  });

  it("labels each connection with its supplier and status", async () => {
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-qwen00000000",
          kind: "qwen-token-plan-individual",
          name: "Qwen",
        }),
        connection({
          id: "conn-kimi00000000",
          kind: "kimi-coding",
          name: "Kimi",
          status: "authenticationRequired",
          credential: null,
        }),
        connection({
          id: "conn-gemini000000",
          kind: "google",
          name: "Gemini",
          status: "credentialUnreadable",
        }),
        connection({
          id: "conn-copilot00000",
          kind: "github-copilot",
          name: "Copilot",
          status: "signedIn",
          credential: "oauth",
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();

    expect(
      await screen.findByText("Qwen Token Plan (individual) · API key stored"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Kimi Code · Sign in or enter an API key"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Google Gemini API key · Enter the API key again"),
    ).toBeInTheDocument();
    expect(screen.getByText("GitHub Copilot · Signed in")).toBeInTheDocument();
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
          status: "credentialUnreadable",
          credential: "oauth",
        }),
        connection({
          id: "conn-kimikey00000",
          kind: "kimi-coding",
          name: "Kimi key",
          status: "credentialUnreadable",
          credential: "apiKey",
        }),
        connection({
          id: "conn-google00000",
          kind: "google",
          name: "Wrong credential",
          status: "credentialUnreadable",
          credential: "oauth",
        }),
      ],
      claudeCode: { found: false, version: null },
    });
    renderPage();

    expect(
      await screen.findByText("Kimi Code · Sign in again"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Kimi Code · Enter the API key again"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Google Gemini API key · Enter the API key again"),
    ).toBeInTheDocument();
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
    expect(
      screen.getByText("Anthropic API key · API key stored"),
    ).toBeInTheDocument();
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

  it("shows the quota windows of a subscription with the time passed in each", async () => {
    const now = Date.now();
    api.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-work00000000",
          kind: "anthropic",
          name: "Claude Max",
          status: "signedIn",
          credential: "oauth",
        }),
        connection({
          id: "conn-api000000000",
          kind: "anthropic-api",
          name: "Anthropic API",
        }),
      ],
      claudeCode: { found: true, version: "2.1.341" },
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
      ],
    });

    renderPage();

    const quota = await screen.findByRole("list", { name: "Quota" });
    const rows = within(quota).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("5-hour");
    expect(rows[0]).toHaveTextContent("23%");
    expect(rows[0]).toHaveTextContent("Resets in 2 hours");
    expect(rows[0]).toHaveTextContent("3 hr of 5 hr passed");
    expect(rows[1]).toHaveTextContent("Weekly, Opus");
    expect(rows[1]).toHaveTextContent("95%");
    expect(rows[2]).toHaveTextContent("Extra usage");
    expect(rows[2]).toHaveTextContent("Off");
    expect(screen.getByText(/Updated 2 minutes ago/)).toBeVisible();
    expect(screen.getAllByRole("list", { name: "Quota" })).toHaveLength(1);
  });
});
