import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  ModelConnectionDto,
  SubscriptionSignInEvent,
} from "@/definitions/modelConnection.defn";

const fake = vi.hoisted(() => ({
  client: {
    modelConnections: {
      list: vi.fn(),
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

const { EndpointDialog } = await import("./EndpointDialog");
const { SubscriptionDialog } = await import("./SubscriptionDialog");

const api = fake.client.modelConnections;

const endpoint: ModelConnectionDto = {
  id: "conn-local0000000",
  kind: "endpoint",
  name: "Local",
  capacityWeight: 1,
  status: "keyStored",
  credential: "apiKey",
  endpoint: {
    baseUrl: "http://127.0.0.1:11434/v1",
    models: [
      {
        id: "llama",
        name: "Llama",
        contextWindow: 32_768,
        maxTokens: 4096,
        images: false,
        reasoning: false,
      },
    ],
  },
  models: [],
};

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.list.mockResolvedValue({
    connections: [],
    claudeCode: { found: true, version: "2.1.309" },
  });
  api.saveEndpoint.mockResolvedValue({
    connections: [],
    claudeCode: { found: true, version: "2.1.309" },
  });
});

describe("EndpointDialog", () => {
  it("keeps endpoint actions outside the scrolling form", () => {
    renderWithProviders(
      <EndpointDialog connection={endpoint} onClose={vi.fn()} />,
    );
    const body = screen
      .getByLabelText("Name")
      .closest('[data-slot="dialog-body"]');
    expect(body).not.toBeNull();
    expect(body).toContainElement(
      screen.getByRole("button", { name: "Test endpoint" }),
    );
    expect(body).not.toContainElement(
      screen.getByRole("button", { name: "Save endpoint" }),
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("keeps unsaved endpoint edits when Cancel is declined", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <EndpointDialog connection={endpoint} onClose={onClose} />,
    );
    await user.type(screen.getByLabelText("Name"), " changed");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("Local changed");
    confirm.mockRestore();
  });

  it("adds a loaded model and saves the endpoint without a key", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    api.listEndpointModels.mockResolvedValue({ ok: true, ids: ["llama"] });
    renderWithProviders(
      <EndpointDialog connection={undefined} onClose={onClose} />,
    );

    await user.type(screen.getByLabelText("Name"), "Local");
    await user.type(
      screen.getByLabelText("Base URL"),
      "http://127.0.0.1:11434/v1/",
    );
    await user.click(screen.getByRole("button", { name: "Load models" }));
    await user.click(await screen.findByRole("button", { name: "llama" }));
    await user.click(screen.getByRole("button", { name: "Save endpoint" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.listEndpointModels.mock.calls[0]?.[0]).toEqual({
      baseUrl: "http://127.0.0.1:11434/v1/",
    });
    expect(api.saveEndpoint.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      name: "Local",
      baseUrl: "http://127.0.0.1:11434/v1/",
      models: [
        {
          id: "llama",
          name: "llama",
          contextWindow: 32_768,
          maxTokens: 8192,
          images: false,
          reasoning: false,
        },
      ],
    });
  });

  it("asks before it discards unsaved changes", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <EndpointDialog connection={undefined} onClose={onClose} />,
    );

    await user.type(screen.getByLabelText("Name"), "Local");
    await user.keyboard("{Escape}");

    expect(confirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("shows field errors and does not save an empty form", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <EndpointDialog connection={undefined} onClose={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Save endpoint" }));

    expect(
      await screen.findByText("Enter a name of 1 to 60 characters."),
    ).toBeInTheDocument();
    expect(screen.getByText("Add at least one model.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(api.saveEndpoint).not.toHaveBeenCalled();
  });

  it("keeps the stored key unless the user removes it", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <EndpointDialog connection={endpoint} onClose={vi.fn()} />,
    );

    expect(screen.getByLabelText("API key (optional)")).toHaveValue("");
    expect(screen.getByText(/A key is stored/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("checkbox", { name: "Remove the stored key" }),
    );
    await user.click(screen.getByRole("button", { name: "Save endpoint" }));

    await waitFor(() => {
      expect(api.saveEndpoint).toHaveBeenCalled();
    });
    expect(api.saveEndpoint.mock.calls[0]?.[0]).toMatchObject({
      id: endpoint.id,
      clearKey: true,
    });
    expect(api.saveEndpoint.mock.calls[0]?.[0]).not.toHaveProperty("key");
  });

  it("tests the values in the dialog and shows the answer", async () => {
    const user = userEvent.setup();
    api.testEndpoint.mockResolvedValue({
      ok: true,
      model: "Llama",
      durationMs: 1200,
    });
    renderWithProviders(
      <EndpointDialog connection={endpoint} onClose={vi.fn()} />,
    );

    await user.type(screen.getByLabelText("API key (optional)"), "new-key");
    await user.click(screen.getByRole("button", { name: "Test endpoint" }));

    expect(
      await screen.findByText("Llama answered in 1.2 s."),
    ).toBeInTheDocument();
    expect(api.testEndpoint.mock.calls[0]?.[0]).toMatchObject({
      id: endpoint.id,
      baseUrl: endpoint.endpoint?.baseUrl,
      key: "new-key",
    });
  });
});

describe("SubscriptionDialog", () => {
  it("saves name and decimal capacity together without replacing authentication", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const connection: ModelConnectionDto = {
      id: "conn-work00000000",
      name: "Work",
      kind: "anthropic",
      capacityWeight: 5,
      status: "signedIn",
      credential: "oauth",
      endpoint: null,
      models: [],
    };
    const data = {
      connections: [connection],
      claudeCode: { found: true, version: "2" },
    };
    api.list.mockResolvedValue(data);
    api.rename.mockResolvedValue(data);
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const { orpc } = await import("@/lib/orpc");
    queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
    render(
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>
          <SubscriptionDialog
            kind="anthropic"
            connectionId={connection.id}
            onClose={onClose}
          />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );
    await screen.findByDisplayValue("Work");
    expect(screen.getByLabelText("Capacity weight")).toHaveValue(5);
    expect(
      screen.getByLabelText("Capacity weight"),
    ).toHaveAccessibleDescription(/Relative capacity/);
    await user.clear(screen.getByLabelText("Capacity weight"));
    await user.type(screen.getByLabelText("Capacity weight"), "2.5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.rename.mock.calls[0]?.[0]).toEqual({
      id: connection.id,
      name: "Work",
      capacityWeight: 2.5,
    });
    expect(api.signIn).not.toHaveBeenCalled();
  });

  it("signs in with the pasted code and then offers a test", async () => {
    const user = userEvent.setup();
    let answered: (() => void) | undefined;
    const answer = new Promise<void>((resolve) => {
      answered = resolve;
    });
    api.answerSignIn.mockImplementation(() => {
      answered?.();
      return Promise.resolve();
    });
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-1", kind: "anthropic" };
        yield {
          type: "authUrl",
          url: "https://claude.ai/oauth/authorize?x=1",
          instructions: null,
        };
        yield {
          type: "prompt",
          promptId: "prompt-1",
          promptType: "manualCode",
          message: "Paste the authorization code:",
          placeholder: null,
          options: null,
          allowEmpty: false,
        };
        await answer;
        yield { type: "progress", message: null };
        yield { type: "done", id: "conn-work00000000" };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="anthropic"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Work");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("link", {
        name: /Open the Anthropic sign-in page/,
      }),
    ).toHaveAttribute("href", "https://claude.ai/oauth/authorize?x=1");
    await user.type(
      await screen.findByLabelText("Code from Anthropic"),
      "abc#def",
    );
    await user.click(screen.getByRole("button", { name: "Submit code" }));

    expect(await screen.findByText(/Signed in\./)).toBeInTheDocument();
    expect(api.signIn.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      mode: "create",
      kind: "anthropic",
      name: "Work",
    });
    expect(api.answerSignIn.mock.calls[0]?.[0]).toEqual({
      flowId: "flow-1",
      promptId: "prompt-1",
      value: "abc#def",
    });
    expect(
      screen.getByRole("button", { name: "Test connection" }),
    ).toBeInTheDocument();
  });

  it("warns when Claude Code is not installed", async () => {
    api.list.mockResolvedValue({
      connections: [],
      claudeCode: { found: false, version: null },
    });
    renderWithProviders(
      <SubscriptionDialog
        kind="anthropic"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/Claude Code is not installed on the server/),
    ).toBeInTheDocument();
  });

  it("asks for a name before it starts the sign-in", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SubscriptionDialog
        kind="anthropic"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      screen.getByText("Enter a name for the connection."),
    ).toBeInTheDocument();
    expect(api.signIn).not.toHaveBeenCalled();
  });

  it("shows why a sign-in failed", async () => {
    const user = userEvent.setup();
    api.signIn.mockImplementation(
      function* (): Generator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-1", kind: "anthropic" };
        yield { type: "failed", reason: "duplicateName", detail: null };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="anthropic"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Work");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText(
        "Another connection has this name. Choose another name.",
      ),
    ).toBeInTheDocument();
  });
});
