import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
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
      saveProviderKey: vi.fn(),
      rename: vi.fn(),
      test: vi.fn(),
      signIn: vi.fn(),
      answerSignIn: vi.fn(),
      quotas: vi.fn(),
      quotaHistory: vi.fn(),
    },
    modelPools: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { SubscriptionDialog } = await import("./SubscriptionDialog");
const { orpc } = await import("@/lib/orpc");

const api = fake.client.modelConnections;

function newQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderWithProviders(
  node: ReactNode,
  queryClient: QueryClient = newQueryClient(),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

function answerGate() {
  let release: (() => void) | undefined;
  const answered = new Promise<void>((resolve) => {
    release = resolve;
  });
  api.answerSignIn.mockImplementation(() => {
    release?.();
    return Promise.resolve();
  });
  return answered;
}

function list(connections: ModelConnectionDto[] = []) {
  return { connections, claudeCode: { found: false, version: null } };
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.list.mockResolvedValue(list());
});

describe("SubscriptionDialog for new suppliers", () => {
  it("validates capacity before creating an OAuth flow", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("Name"), "Weighted");
    const weight = screen.getByLabelText("Capacity weight");
    expect(weight).toHaveValue(1);
    await user.clear(weight);
    await user.type(weight, "0");
    expect(
      screen.queryByText("Enter a capacity weight greater than 0."),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      screen.getByText("Enter a capacity weight greater than 0."),
    ).toBeInTheDocument();
    expect(weight).toHaveFocus();
    expect(weight).toHaveAccessibleDescription(
      /Enter a capacity weight greater than 0/,
    );
    expect(api.signIn).not.toHaveBeenCalled();
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield await Promise.resolve<SubscriptionSignInEvent>({
          type: "failed",
          reason: "failed",
          detail: null,
        });
      },
    );
    await user.clear(weight);
    await user.type(weight, "1.75");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(api.signIn).toHaveBeenCalled();
    });
    expect(api.signIn.mock.calls[0]?.[0]).toEqual({
      mode: "create",
      kind: "openai",
      name: "Weighted",
      capacityWeight: 1.75,
    });
  });

  it("saves subscription name and capacity together without reauthenticating", async () => {
    const user = userEvent.setup();
    const connection: ModelConnectionDto = {
      id: "conn-work00000000",
      kind: "openai",
      name: "Work",
      capacityWeight: 2.5,
      status: "signedIn",
      credential: "oauth",
      endpoint: null,
      models: [],
    };
    const queryClient = newQueryClient();
    api.list.mockResolvedValue(list([connection]));
    queryClient.setQueryData(
      orpc.modelConnections.list.queryKey(),
      list([connection]),
    );
    api.rename.mockResolvedValue(
      list([{ ...connection, name: "Team", capacityWeight: 3.75 }]),
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={connection.id}
        onClose={vi.fn()}
      />,
      queryClient,
    );
    const weight = screen.getByLabelText("Capacity weight");
    expect(weight).toHaveValue(2.5);
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Team");
    await user.clear(weight);
    await user.type(weight, "3.75");
    await user.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(
      await screen.findByText("Connection details saved."),
    ).toBeInTheDocument();
    expect(api.rename.mock.calls[0]?.[0]).toEqual({
      id: connection.id,
      name: "Team",
      capacityWeight: 3.75,
    });
    expect(api.signIn).not.toHaveBeenCalled();
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield await Promise.resolve<SubscriptionSignInEvent>({
          type: "failed",
          reason: "failed",
          detail: null,
        });
      },
    );
    await user.clear(weight);
    await user.type(weight, "9");
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    await waitFor(() => {
      expect(api.signIn).toHaveBeenCalled();
    });
    expect(api.signIn.mock.calls[0]?.[0]).toEqual({
      mode: "replace",
      id: connection.id,
    });
  });

  it.each(["anthropic", "openai-codex"] as const)(
    "clears old %s quota and cached charts on account replacement",
    async (kind) => {
      const connection: ModelConnectionDto = {
        id: "conn-work00000000",
        kind,
        name: "Work",
        capacityWeight: 1,
        status: "signedIn",
        credential: "oauth",
        endpoint: null,
        models: [],
      };
      const data = {
        connections: [connection],
        claudeCode: { found: true, version: "test" },
      };
      const queryClient = newQueryClient();
      api.list.mockResolvedValue(data);
      queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
      const quotasKey = orpc.modelConnections.quotas.queryKey();
      const historyKey = orpc.modelConnections.quotaHistory.queryKey({
        input: {
          connectionId: connection.id,
          window: "5h",
          generation: null,
          reset: null,
        },
      });
      queryClient.setQueryData(quotasKey, {
        quotas: [
          {
            connectionId: connection.id,
            windows: [],
            extraUsage: null,
            observedAt: null,
          },
        ],
      });
      queryClient.setQueryData(historyKey, {
        start: 1,
        end: 2,
        known: true,
        points: [{ at: 1, used: 34 }],
      });
      api.signIn.mockImplementation(async function* () {
        yield await Promise.resolve({ type: "done", id: connection.id });
      });
      renderWithProviders(
        <SubscriptionDialog
          kind={kind}
          connectionId={connection.id}
          onClose={vi.fn()}
        />,
        queryClient,
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Sign in again" }),
      );
      await waitFor(() => {
        expect(queryClient.getQueryData(quotasKey)).toEqual({ quotas: [] });
      });
      expect(queryClient.getQueryData(historyKey)).toBeUndefined();
    },
  );
  it("warns before discarding an unsaved subscription capacity", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={onClose}
      />,
    );
    await user.clear(screen.getByLabelText("Capacity weight"));
    await user.type(screen.getByLabelText("Capacity weight"), "2.5");
    await user.keyboard("{Escape}");
    expect(confirm).toHaveBeenCalledWith(
      "Discard your changes to this connection?",
    );
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("asks only to cancel an active sign-in when details are dirty", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    let finish: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-active", kind: "openai" };
        yield { type: "progress", message: "Waiting for authorization" };
        await finished;
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={onClose}
      />,
    );
    try {
      await user.type(screen.getByLabelText("Name"), "Weighted");
      await user.clear(screen.getByLabelText("Capacity weight"));
      await user.type(screen.getByLabelText("Capacity weight"), "2.5");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(
        await screen.findByText("Waiting for authorization"),
      ).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith("Cancel the sign-in?");
      expect(onClose).not.toHaveBeenCalled();
      confirm.mockClear();
      confirm.mockReturnValue(true);
      await user.keyboard("{Escape}");
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith("Cancel the sign-in?");
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      finish?.();
      confirm.mockRestore();
    }
  });

  it("accepts a blank Copilot domain and shows the device code", async () => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    const answered = answerGate();
    let finish: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-1", kind: "github-copilot" };
        yield {
          type: "prompt",
          promptId: "domain",
          promptType: "text",
          message: "GitHub Enterprise URL/domain (blank for github.com)",
          placeholder: "company.ghe.com",
          options: null,
          allowEmpty: true,
        };
        await answered;
        yield {
          type: "deviceCode",
          userCode: "ABCD-1234",
          verificationUri: "https://github.com/login/device",
          expiresInSeconds: 900,
        };
        await finished;
        yield { type: "done", id: "conn-copilot000000" };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="github-copilot"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Connect GitHub Copilot" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Copilot");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const domain = await screen.findByLabelText(
      "GitHub Enterprise domain (optional)",
    );
    expect(domain).toHaveAttribute("placeholder", "company.ghe.com");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      await screen.findByRole("link", { name: /Open the verification page/ }),
    ).toHaveAttribute("href", "https://github.com/login/device");
    expect(screen.getByText("ABCD-1234")).toBeInTheDocument();
    expect(screen.getByText(/The code expires at/)).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for you to approve the sign-in…"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("ABCD-1234");
    expect(await screen.findByText("Code copied.")).toBeInTheDocument();

    finish?.();
    expect(await screen.findByText(/Signed in\./)).toBeInTheDocument();
    expect(screen.queryByText("ABCD-1234")).not.toBeInTheDocument();
    expect(api.signIn.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      mode: "create",
      kind: "github-copilot",
      name: "Copilot",
    });
    expect(api.answerSignIn.mock.calls[0]?.[0]).toEqual({
      flowId: "flow-1",
      promptId: "domain",
      value: "",
    });
    writeText.mockRestore();
  });

  it("sends the full ChatGPT redirect URL", async () => {
    const user = userEvent.setup();
    const answered = answerGate();
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-2", kind: "openai" };
        yield {
          type: "authUrl",
          url: "https://auth.openai.com/oauth/authorize?x=1",
          instructions: null,
        };
        yield {
          type: "prompt",
          promptId: "redirect",
          promptType: "manualCode",
          message:
            "Complete login in your browser, or paste the final redirect URL here:",
          placeholder: "http://127.0.0.1:1455/auth/callback",
          options: null,
          allowEmpty: false,
        };
        await answered;
        yield {
          type: "progress",
          message: "Exchanging authorization code for tokens...",
        };
        yield { type: "done", id: "conn-chatgpt00000" };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "ChatGPT");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("link", {
        name: /Open the ChatGPT sign-in page/,
      }),
    ).toHaveAttribute("href", "https://auth.openai.com/oauth/authorize?x=1");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(
      screen.getByText(
        "Enter the address from the address bar of the browser.",
      ),
    ).toBeInTheDocument();
    expect(api.answerSignIn).not.toHaveBeenCalled();

    const input = screen.getByLabelText("Redirect URL");
    for (const invalid of [
      "abc",
      "https://example.com/auth/callback?code=abc&state=xyz&client_id=id",
      "http://127.0.0.1:1455/auth/callback?code=abc&state=xyz",
    ]) {
      await user.clear(input);
      await user.type(input, invalid);
      await user.click(screen.getByRole("button", { name: "Submit" }));
      expect(
        screen.getByText(/Paste the full redirect URL starting with/),
      ).toBeInTheDocument();
      expect(input).toHaveFocus();
      expect(api.answerSignIn).not.toHaveBeenCalled();
    }
    await user.clear(input);
    const redirect =
      "http://127.0.0.1:1455/auth/callback?code=abc&state=xyz&client_id=id";
    await user.type(screen.getByLabelText("Redirect URL"), redirect);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText(/Signed in\./)).toBeInTheDocument();
    expect(api.answerSignIn.mock.calls[0]?.[0]).toEqual({
      flowId: "flow-2",
      promptId: "redirect",
      value: redirect,
    });
  });

  it("keeps the Codex redirect prompt when the method answer arrives late", async () => {
    const user = userEvent.setup();
    const methodSent = Promise.withResolvers<undefined>();
    const methodAcknowledged = Promise.withResolvers<undefined>();
    const redirectSent = Promise.withResolvers<undefined>();
    api.answerSignIn
      .mockImplementationOnce(() => {
        methodSent.resolve(undefined);
        return methodAcknowledged.promise;
      })
      .mockImplementationOnce(() => {
        redirectSent.resolve(undefined);
        return Promise.resolve();
      });
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-codex", kind: "openai-codex" };
        yield {
          type: "prompt",
          promptId: "method",
          promptType: "select",
          message: "Login method",
          placeholder: null,
          options: [
            { id: "browser", label: "Browser login", description: null },
          ],
          allowEmpty: false,
        };
        await methodSent.promise;
        yield { type: "promptClosed", promptId: "method" };
        yield {
          type: "prompt",
          promptId: "redirect",
          promptType: "manualCode",
          message: "Paste the redirect URL",
          placeholder: null,
          options: null,
          allowEmpty: false,
        };
        await redirectSent.promise;
        yield { type: "done", id: "conn-codex0000000" };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai-codex"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("Name"), "Codex");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.click(
      await screen.findByRole("radio", { name: "Browser login" }),
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const input = await screen.findByLabelText("Redirect URL");
    await act(async () => {
      methodAcknowledged.resolve(undefined);
      await methodAcknowledged.promise;
    });
    const redirect = "http://localhost:1455/auth/callback?code=abc&state=xyz";
    await user.type(input, redirect);
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/Signed in\./)).toBeInTheDocument();
    expect(api.answerSignIn.mock.calls[1]?.[0]).toEqual({
      flowId: "flow-codex",
      promptId: "redirect",
      value: redirect,
    });
  });

  it("hides a prompt that the server closed", async () => {
    const user = userEvent.setup();
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-3", kind: "openai" };
        yield {
          type: "prompt",
          promptId: "redirect",
          promptType: "manualCode",
          message: "Paste the final redirect URL",
          placeholder: null,
          options: null,
          allowEmpty: false,
        };
        yield { type: "promptClosed", promptId: "redirect" };
        await new Promise(() => undefined);
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "ChatGPT");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.queryByLabelText("Redirect URL")).not.toBeInTheDocument();
    });
  });

  it("explains a busy ChatGPT callback port", async () => {
    const user = userEvent.setup();
    api.signIn.mockImplementation(
      function* (): Generator<SubscriptionSignInEvent> {
        yield { type: "failed", reason: "busy", detail: null };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="openai"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "ChatGPT");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Another ChatGPT sign-in is using the callback port",
    );
  });

  it("answers a provider choice", async () => {
    const user = userEvent.setup();
    const answered = answerGate();
    api.signIn.mockImplementation(
      async function* (): AsyncGenerator<SubscriptionSignInEvent> {
        yield { type: "started", flowId: "flow-4", kind: "kimi-coding" };
        yield {
          type: "prompt",
          promptId: "choice",
          promptType: "select",
          message: "Choose a region",
          placeholder: null,
          options: [
            { id: "global", label: "Global", description: null },
            { id: "cn", label: "China", description: "Mainland" },
          ],
          allowEmpty: false,
        };
        await answered;
        yield { type: "done", id: "conn-kimi00000000" };
      },
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="kimi-coding"
        connectionId={undefined}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Kimi");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.getByText("Choose an option.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /China/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/Signed in\./)).toBeInTheDocument();
    expect(api.answerSignIn.mock.calls[0]?.[0]).toEqual({
      flowId: "flow-4",
      promptId: "choice",
      value: "cn",
    });
  });

  it("offers Kimi sign-in first and a coding-plan key instead", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    api.saveProviderKey.mockResolvedValue(list());
    renderWithProviders(
      <SubscriptionDialog
        kind="kimi-coding"
        connectionId={undefined}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByRole("radio", { name: "Sign in with Kimi" }),
    ).toBeChecked();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    await user.click(
      screen.getByRole("radio", { name: "Enter a coding-plan API key" }),
    );
    await user.type(screen.getByLabelText("Name"), "Kimi plan");
    await user.click(screen.getByRole("button", { name: "Save connection" }));
    expect(screen.getByText("Enter the API key.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("API key"), "sk-kimi");
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.signIn).not.toHaveBeenCalled();
    expect(api.saveProviderKey.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      kind: "kimi-coding",
      name: "Kimi plan",
      key: "sk-kimi",
    });
  });

  it("requires a replacement for an unreadable Kimi key", async () => {
    const kimi: ModelConnectionDto = {
      id: "conn-kimi00000000",
      kind: "kimi-coding",
      name: "Kimi",
      capacityWeight: 1,
      status: "credentialUnreadable",
      credential: "apiKey",
      endpoint: null,
      models: [],
    };
    const user = userEvent.setup();
    const queryClient = newQueryClient();
    api.list.mockResolvedValue(list([kimi]));
    queryClient.setQueryData(
      orpc.modelConnections.list.queryKey(),
      list([kimi]),
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="kimi-coding"
        connectionId={kimi.id}
        onClose={vi.fn()}
      />,
      queryClient,
    );

    expect(
      screen.getByRole("radio", { name: "Enter a coding-plan API key" }),
    ).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save connection" }));
    expect(screen.getByText("Enter the API key.")).toBeInTheDocument();
    expect(api.saveProviderKey).not.toHaveBeenCalled();
  });

  it("keeps the Kimi sign-in dialog open when a replacement key fails verification", async () => {
    const kimi: ModelConnectionDto = {
      id: "conn-kimi00000000",
      kind: "kimi-coding",
      name: "Kimi",
      capacityWeight: 1,
      status: "signedIn",
      credential: "oauth",
      endpoint: null,
      models: [],
    };
    const user = userEvent.setup();
    const queryClient = newQueryClient();
    api.list.mockResolvedValue(list([kimi]));
    queryClient.setQueryData(
      orpc.modelConnections.list.queryKey(),
      list([kimi]),
    );
    api.saveProviderKey.mockRejectedValue(
      new ORPCError("KEY_TEST_FAILED", { defined: true, status: 400 }),
    );
    const onClose = vi.fn();
    renderWithProviders(
      <SubscriptionDialog
        kind="kimi-coding"
        connectionId={kimi.id}
        onClose={onClose}
      />,
      queryClient,
    );
    await user.click(
      screen.getByRole("radio", { name: "Enter a coding-plan API key" }),
    );
    await user.type(screen.getByLabelText("API key"), "invalid-key");
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    expect(
      await screen.findByText(
        "The new key did not pass the connection test. The existing credentials were kept.",
      ),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the stored Kimi key when the key field stays empty", async () => {
    const kimi: ModelConnectionDto = {
      id: "conn-kimi00000000",
      kind: "kimi-coding",
      name: "Kimi",
      capacityWeight: 1,
      status: "keyStored",
      credential: "apiKey",
      endpoint: null,
      models: [],
    };
    const user = userEvent.setup();
    const onClose = vi.fn();
    api.list.mockResolvedValue(list([kimi]));
    api.saveProviderKey.mockResolvedValue(list([kimi]));
    const queryClient = newQueryClient();
    queryClient.setQueryData(
      orpc.modelConnections.list.queryKey(),
      list([kimi]),
    );
    renderWithProviders(
      <SubscriptionDialog
        kind="kimi-coding"
        connectionId={kimi.id}
        onClose={onClose}
      />,
      queryClient,
    );

    expect(
      screen.getByRole("radio", { name: "Enter a coding-plan API key" }),
    ).toBeChecked();
    expect(screen.getByText(/A key is stored/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.saveProviderKey.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      id: kimi.id,
      kind: "kimi-coding",
      name: "Kimi",
    });
  });
});
