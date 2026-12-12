import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  send: vi.fn(),
  verify: vi.fn(),
  navigate: vi.fn(),
  session: { data: null as null | { user: { id: string } }, isPending: false },
  search: {} as { redirectUrl?: string },
}));

vi.mock("@/lib/authClient", () => ({
  authClient: {
    emailOtp: { sendVerificationOtp: fake.send },
    signIn: { emailOtp: fake.verify },
    useSession: () => fake.session,
  },
}));
vi.mock("@/shared-env", () => ({
  sharedEnv: { ORIGIN: "https://orchestrator.example" },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => fake.navigate,
  Link: ({
    children,
    to,
    className,
  }: {
    children: ReactNode;
    to: string;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const { Route } = await import("./signin");
const Page = Route.options.component as ComponentType;

function renderPage() {
  vi.spyOn(Route, "useSearch").mockImplementation(() => fake.search);
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

async function requestCode() {
  const user = userEvent.setup();
  await user.type(
    screen.getByRole("textbox", { name: "Email" }),
    "person@example.com",
  );
  await user.click(screen.getByRole("button", { name: "Send Sign-In Code" }));
  await screen.findByLabelText("Verification Code");
  return user;
}

const originalElementFromPoint = Object.getOwnPropertyDescriptor(
  document,
  "elementFromPoint",
);
beforeAll(() => {
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => null,
  });
});
afterAll(() => {
  if (originalElementFromPoint === undefined)
    Reflect.deleteProperty(document, "elementFromPoint");
  else
    Object.defineProperty(
      document,
      "elementFromPoint",
      originalElementFromPoint,
    );
});

afterEach(cleanup);

beforeEach(() => {
  fake.send.mockReset().mockResolvedValue({});
  fake.verify.mockReset().mockResolvedValue({});
  fake.navigate.mockReset();
  fake.search = {};
  fake.session = { data: null, isPending: false };
});

describe("sign-in", () => {
  it("shows the brand, one field and one primary action with email focus", () => {
    renderPage();
    expect(
      screen.getByRole("link", { name: "Agent Orchestrator" }),
    ).toHaveAttribute("href", "/");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByLabelText("Email")).toHaveFocus();
    expect(
      screen.queryByText(/Sign in with your email/),
    ).not.toBeInTheDocument();
  });

  it("keeps email and shows a readable send failure", async () => {
    fake.send.mockResolvedValue({ error: { code: "SERVICE_ERROR" } });
    renderPage();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "person@example.com");
    await user.click(screen.getByRole("button", { name: "Send Sign-In Code" }));
    expect(
      await screen.findByText("Failed to send code. Try again."),
    ).toBeVisible();
    expect(screen.getByLabelText("Email")).toHaveValue("person@example.com");
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("requests, resends and changes email with focus restored", async () => {
    renderPage();
    const user = await requestCode();
    const code = screen.getByLabelText("Verification Code");
    expect(code).toHaveFocus();
    expect(fake.send).toHaveBeenCalledWith({
      email: "person@example.com",
      type: "sign-in",
    });
    await user.type(code, "123456");
    await user.click(screen.getByRole("button", { name: "Resend Code" }));
    await waitFor(() => {
      expect(fake.send).toHaveBeenCalledTimes(2);
    });
    expect(code).toHaveValue("");
    expect(code).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Use Another Email" }));
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("shows and focuses incomplete-code validation", async () => {
    renderPage();
    const user = await requestCode();
    await user.click(
      screen.getByRole("button", { name: "Verify and Sign In" }),
    );
    expect(
      await screen.findByText("Enter the 6-digit code from your email."),
    ).toBeVisible();
    expect(screen.getByLabelText("Verification Code")).toHaveFocus();
    expect(fake.verify).not.toHaveBeenCalled();
  });

  it.each([
    ["INVALID_OTP", "That code is not valid. Please try again."],
    ["OTP_EXPIRED", "That code has expired. Request a new one."],
    ["TOO_MANY_ATTEMPTS", "Too many failed attempts. Request a new code."],
    ["SERVICE_ERROR", "Failed to verify code. Please try again later."],
  ])("shows %s beside the code and restores focus", async (code, message) => {
    fake.verify.mockResolvedValue({ error: { code } });
    renderPage();
    const user = await requestCode();
    const input = screen.getByLabelText("Verification Code");
    await user.type(input, "123456");
    await user.click(
      screen.getByRole("button", { name: "Verify and Sign In" }),
    );
    expect(await screen.findByText(message)).toBeVisible();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveFocus();
    expect(fake.navigate).not.toHaveBeenCalled();
  });

  it("keeps resend failures visible", async () => {
    renderPage();
    const user = await requestCode();
    fake.send.mockResolvedValue({ error: { code: "SERVICE_ERROR" } });
    await user.click(screen.getByRole("button", { name: "Resend Code" }));
    expect(
      await screen.findByText("Failed to resend code. Please try again later."),
    ).toBeVisible();
  });

  it.each([
    [undefined, "/agents"],
    ["/settings/models?tab=pools#strong", "/settings/models?tab=pools#strong"],
    ["https://orchestrator.example/agents", "/agents"],
    ["https://outside.example/", "/agents"],
    ["//outside.example/path", "/agents"],
    ["https://orchestrator.example//outside.example", "/agents"],
    ["javascript:alert(1)", "/agents"],
  ])("verifies with safe redirect %s", async (redirectUrl, expected) => {
    fake.search = redirectUrl === undefined ? {} : { redirectUrl };
    renderPage();
    const user = await requestCode();
    await user.type(screen.getByLabelText("Verification Code"), "123456");
    await user.click(
      screen.getByRole("button", { name: "Verify and Sign In" }),
    );
    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith({ to: expected });
    });
    expect(fake.verify).toHaveBeenCalledWith({
      email: "person@example.com",
      otp: "123456",
    });
  });

  it("safely redirects an existing session", async () => {
    fake.session.data = { user: { id: "user" } };
    fake.search = { redirectUrl: "https://outside.example/" };
    renderPage();
    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith({ to: "/agents" });
    });
  });
});
