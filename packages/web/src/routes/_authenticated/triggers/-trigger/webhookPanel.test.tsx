import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { WebhookDto } from "@/definitions/trigger.defn";

const fake = vi.hoisted(() => ({
  client: { triggers: { webhookRequests: vi.fn() } },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
const { WebhookPanel } = await import("./WebhookPanel");

function show(webhook: Partial<WebhookDto>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <WebhookPanel
          triggerId="trigger"
          webhook={{
            url: "https://example.test/hook",
            purpose: "",
            signingSecretKey: null,
            signing: "private",
            signingState: "missing",
            signingSecretDeleted: false,
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            requestCount: 0,
            lastRequestAt: null,
            ...webhook,
          }}
          ownedByPerson
          onTest={() => {}}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("WebhookPanel", () => {
  beforeEach(() => {
    fake.client.triggers.webhookRequests.mockResolvedValue({
      requests: [],
      nextCursor: null,
    });
  });

  it("says a private key is missing without pointing to Settings", async () => {
    show({});
    expect(await screen.findByText("Private to this webhook")).toBeVisible();
    expect(screen.getByText("Signing secret has no value")).toBeVisible();
    expect(screen.queryByText("Enter the secret in Settings")).toBeNull();
  });

  it("points to Settings when a shared secret has no value", async () => {
    show({ signing: "shared", signingSecretKey: "hook" });
    expect(
      await screen.findByText("Enter the secret in Settings"),
    ).toBeVisible();
  });

  it("asks for another signing secret when the shared one was deleted", async () => {
    show({
      signing: "shared",
      signingSecretKey: "hook",
      signingSecretDeleted: true,
    });
    expect(await screen.findByText("Signing secret was deleted")).toBeVisible();
    expect(
      screen.getByText(
        "Requests are refused. Choose a signing secret below and save.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("Enter the secret in Settings")).toBeNull();
  });
});
