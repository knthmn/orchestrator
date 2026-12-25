import { screen, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  useNavigate: () => navigate,
}));
vi.mock("../../triggers/-trigger/TriggerForm", () => ({
  TriggerForm: ({ onCancel }: { onCancel: () => void }) => (
    <button onClick={onCancel}>Cancel</button>
  ),
}));
const { Route } = await import("../integrations/webhooks/new");

it("returns to the webhooks list when a new webhook is cancelled", async () => {
  const NewWebhook = Route.options.component as ComponentType;
  render(
    <ComponentTestingProvider>
      <NewWebhook />
    </ComponentTestingProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(navigate).toHaveBeenCalledWith({
    to: "/settings/integrations/webhooks",
  });
});
