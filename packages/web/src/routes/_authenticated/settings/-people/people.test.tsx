import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type {
  LinkedAccountDto,
  PersonDto,
} from "@/definitions/integration.defn";

mockElementSize();
const fake = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  personId: "ann",
  navigate: vi.fn(),
  client: {
    integrations: {
      people: vi.fn(),
      list: vi.fn(),
      kinds: vi.fn(),
      suggestedAccounts: vi.fn(),
      addIdentity: vi.fn(),
      linkSuggestedAccount: vi.fn(),
      removeIdentity: vi.fn(),
    },
    oauth: { identityApps: vi.fn(), startIdentityLink: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@/lib/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "ann" } } }) },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => fake.search,
    useParams: () => ({ personId: fake.personId }),
    useNavigate: () => fake.navigate,
  }),
  Link: ({
    params,
    children,
  }: {
    params?: { personId: string };
    children: ReactNode;
  }) => <a href={`/settings/people/${params?.personId ?? ""}`}>{children}</a>,
}));
const { Route: ListRoute } = await import("../people/index");
const { Route: PersonRoute } = await import("../people/$personId");
const { setIdentityLinkResult } = await import("./identityLinkResult");

const account = (
  changes: Partial<LinkedAccountDto> = {},
): LinkedAccountDto => ({
  kind: "github",
  externalUserId: "7",
  handle: "ann-codes",
  source: "signin",
  email: null,
  linkedAt: new Date("2026-01-02T00:00:00Z"),
  ...changes,
});
const person = (
  id: string,
  name: string,
  accounts: LinkedAccountDto[] = [],
): PersonDto => ({ id, name, email: `${id}@example.test`, accounts });

beforeEach(() => {
  fake.search = {};
  fake.personId = "ann";
  fake.navigate.mockReset();
  for (const group of Object.values(fake.client))
    for (const mock of Object.values(group)) mock.mockReset();
  fake.client.integrations.people.mockResolvedValue({
    people: [
      person("bob", "Bob", [account({ externalUserId: "8", handle: "bobby" })]),
      person("ann", "Zoe Ann", [account(), account({ kind: "notion" })]),
      person("cara", ""),
    ],
  });
  fake.client.integrations.kinds.mockResolvedValue({
    kinds: [
      { kind: "github", name: "GitHub" },
      { kind: "notion", name: "Notion" },
    ],
  });
  fake.client.integrations.list.mockResolvedValue({ integrations: [] });
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [],
  });
  fake.client.oauth.identityApps.mockResolvedValue({});
});

function show(Page: ComponentType | undefined) {
  if (Page === undefined) throw new Error("Missing route component");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}
const showList = () => show(ListRoute.options.component);
const showPerson = () => show(PersonRoute.options.component);

it("lists you first, then everyone by name with their number of accounts", async () => {
  showList();
  const table = await screen.findByRole("table", { name: "People" });
  const [, ...rows] = within(table).getAllByRole("row");
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^Zoe Ann \(you\).*2 accounts$/),
    expect.stringMatching(/^Bob.*1 account$/),
    expect.stringMatching(/^cara@example\.test.*None$/),
  ]);
  expect(within(table).getAllByRole("link")[0]).toHaveAttribute(
    "href",
    "/settings/people/ann",
  );
});

it("finds a person by a linked account", async () => {
  fake.search = { q: "BOBBY" };
  showList();
  const table = await screen.findByRole("table", { name: "People" });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(table).toHaveTextContent("Bob");
});

it("offers a retry when People cannot be loaded", async () => {
  fake.client.integrations.people.mockRejectedValueOnce(new Error("offline"));
  showList();
  expect(await screen.findByText("People could not be loaded.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("table", { name: "People" })).toBeVisible();
});

it("offers Link account only on your own page", async () => {
  fake.personId = "bob";
  showPerson();
  expect(
    await screen.findByRole("button", { name: "Remove bobby" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Link account" })).toBeNull();
});

it("removes an account after a confirmation", async () => {
  fake.client.integrations.removeIdentity.mockResolvedValue(undefined);
  fake.personId = "bob";
  showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Remove bobby" }));
  expect(fake.client.integrations.removeIdentity).not.toHaveBeenCalled();
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Remove account",
    }),
  );
  expect(await screen.findByText("Removed bobby.")).toBeVisible();
  expect(fake.client.integrations.removeIdentity.mock.calls[0]?.[0]).toEqual({
    kind: "github",
    externalUserId: "8",
  });
});

it("links a suggested sender through the checked endpoint", async () => {
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [
      { id: "13", label: "Robin", handle: null, lastEventAt: new Date() },
    ],
  });
  fake.client.integrations.linkSuggestedAccount.mockResolvedValue(
    account({ externalUserId: "13", handle: "Robin", source: "manual" }),
  );
  showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Link account" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(
    await within(dialog).findByRole("combobox", { name: /^Account/ }),
  );
  await user.click(await screen.findByRole("option", { name: /Robin/ }));
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(await screen.findByText("Linked Robin.")).toBeVisible();
  expect(
    fake.client.integrations.linkSuggestedAccount.mock.calls[0]?.[0],
  ).toEqual({ kind: "github", externalUserId: "13" });
  expect(fake.client.integrations.addIdentity).not.toHaveBeenCalled();
});

it("asks for an ID without suggestions and explains a taken account", async () => {
  fake.client.integrations.addIdentity.mockRejectedValue(
    new ORPCError("IDENTITY_EXISTS", { defined: true }),
  );
  showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Link account" }));
  const dialog = await screen.findByRole("dialog");
  const input = await within(dialog).findByLabelText("Account ID");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(within(dialog).getByText("Enter the account ID.")).toBeVisible();
  expect(input).toHaveFocus();
  await user.type(input, "8");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(
    await within(dialog).findByText(
      "This account is already linked to someone.",
    ),
  ).toBeVisible();
  await waitFor(() => {
    expect(input).toHaveFocus();
  });
});

it("keeps the account draft after a refresh fails", async () => {
  const queryClient = showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Link account" }));
  const input = await screen.findByLabelText("Account ID");
  await user.type(input, "draft");
  fake.client.integrations.people.mockRejectedValue(new Error("offline"));
  await act(() => queryClient.refetchQueries());
  expect(input).toHaveValue("draft");
  expect(input).toHaveFocus();
});

it("starts the sign-in of a service that has an app", async () => {
  fake.client.oauth.identityApps.mockResolvedValue({ github: "app" });
  fake.client.oauth.startIdentityLink.mockReturnValue(new Promise(() => {}));
  showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Link account" }));
  await user.click(
    await screen.findByRole("button", { name: "Sign in with GitHub" }),
  );
  await waitFor(() => {
    expect(fake.client.oauth.startIdentityLink.mock.calls[0]?.[0]).toEqual({
      kind: "github",
    });
  });
  expect(
    screen.queryByRole("button", { name: "Sign in with GitLab.com" }),
  ).toBeNull();
});

it("shows the result of an account sign-in once", async () => {
  setIdentityLinkResult({
    kind: "github",
    error: "The sign-in was cancelled.",
  });
  showPerson();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The sign-in was cancelled.",
  );
  cleanup();
  showPerson();
  await screen.findByRole("table", { name: "Linked accounts" });
  expect(screen.queryByRole("alert")).toBeNull();
});

const robin = {
  id: "13",
  label: "Robin",
  handle: null,
  lastEventAt: new Date("2026-01-02T00:00:00Z"),
};

async function openLink() {
  const queryClient = showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Link account" }));
  return { queryClient, user, dialog: await screen.findByRole("dialog") };
}

it("keeps a picked sender on the checked endpoint when suggestions change", async () => {
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [robin],
  });
  fake.client.integrations.linkSuggestedAccount.mockReturnValue(
    new Promise(() => {}),
  );
  const { queryClient, user, dialog } = await openLink();
  const picker = await within(dialog).findByRole("combobox", {
    name: /^Account/,
  });
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: /Robin/ }));
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [],
  });
  await act(() => queryClient.refetchQueries());
  expect(picker).toHaveTextContent("Robin");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(fake.client.integrations.linkSuggestedAccount).toHaveBeenCalledOnce();
  expect(fake.client.integrations.addIdentity).not.toHaveBeenCalled();
});

it("keeps a typed ID when suggestions arrive", async () => {
  const { queryClient, user, dialog } = await openLink();
  const input = await within(dialog).findByLabelText("Account ID");
  await user.type(input, "draft");
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [robin],
  });
  await act(() => queryClient.refetchQueries());
  expect(input).toHaveValue("draft");
  expect(input).toBeVisible();
});

it("keeps suggestions and offers a retry when they cannot be refreshed", async () => {
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [robin],
  });
  const { queryClient, dialog } = await openLink();
  await within(dialog).findByRole("combobox", { name: /^Account/ });
  fake.client.integrations.suggestedAccounts.mockRejectedValue(
    new Error("offline"),
  );
  await act(() => queryClient.refetchQueries());
  expect(
    await within(dialog).findByText("Recent accounts could not be refreshed."),
  ).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Retry" })).toBeVisible();
  expect(
    within(dialog).getByRole("combobox", { name: /^Account/ }),
  ).toBeVisible();
});

it("refreshes People when the dialog closes during a link", async () => {
  const link = Promise.withResolvers<unknown>();
  fake.client.integrations.addIdentity.mockReturnValue(link.promise);
  const { user, dialog } = await openLink();
  const input = await within(dialog).findByLabelText("Account ID");
  await user.type(input, "9");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  await user.type(input, "0");
  expect(input).toHaveValue("9");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  const reads = fake.client.integrations.people.mock.calls.length;
  await act(async () => {
    link.resolve(
      account({ externalUserId: "9", handle: null, source: "manual" }),
    );
    await link.promise;
  });
  expect(await screen.findByText("Linked 9.")).toBeVisible();
  expect(fake.client.integrations.people.mock.calls.length).toBeGreaterThan(
    reads,
  );
});

it("marks the handle, not the ID, when the handle is too long", async () => {
  const { user, dialog } = await openLink();
  const input = await within(dialog).findByLabelText("Account ID");
  const handle = within(dialog).getByLabelText("Handle (optional)");
  await user.type(input, "9");
  await user.click(handle);
  await user.paste("a".repeat(201));
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(handle).toBeInvalid();
  expect(handle).toHaveFocus();
  expect(input).toBeValid();
  await user.clear(handle);
  expect(handle).toBeValid();
  expect(fake.client.integrations.addIdentity).not.toHaveBeenCalled();
});

it("removes one account at a time and names it after its dialog closed", async () => {
  const removal = Promise.withResolvers<undefined>();
  fake.client.integrations.removeIdentity.mockReturnValue(removal.promise);
  fake.client.integrations.people.mockResolvedValue({
    people: [
      person("ann", "Ann", [
        account({ handle: "first" }),
        account({ externalUserId: "8", handle: "second" }),
      ]),
    ],
  });
  showPerson();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Remove first" }));
  const confirm = screen.getByRole("alertdialog");
  await user.click(
    within(confirm).getByRole("button", { name: "Remove account" }),
  );
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  await user.click(screen.getByRole("button", { name: "Remove second" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await act(async () => {
    removal.resolve(undefined);
    await removal.promise;
  });
  expect(await screen.findByText("Removed first.")).toBeVisible();
});

it("starts one sign-in at a time and does not leave after Cancel", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { assign });
  try {
    const started = Promise.withResolvers<{ url: string }>();
    fake.client.oauth.identityApps.mockResolvedValue({
      github: "a",
      gitlab: "b",
    });
    fake.client.oauth.startIdentityLink.mockReturnValue(started.promise);
    const { user, dialog } = await openLink();
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Sign in with GitHub",
      }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Sign in with GitLab.com" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Link to me" }),
    );
    expect(fake.client.oauth.startIdentityLink).toHaveBeenCalledOnce();
    expect(within(dialog).queryByText("Enter the account ID.")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await act(async () => {
      started.resolve({ url: "https://example.test/authorize" });
      await started.promise;
    });
    expect(assign).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps one link running after its dialog closed and shows its failure", async () => {
  const pending = Promise.withResolvers<unknown>();
  fake.client.integrations.addIdentity.mockReturnValue(pending.promise);
  const { user, dialog } = await openLink();
  await user.type(await within(dialog).findByLabelText("Account ID"), "9");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  await user.click(screen.getByRole("button", { name: "Link account" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => {
    pending.reject(new ORPCError("IDENTITY_EXISTS", { defined: true }));
    await pending.promise.catch(() => undefined);
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This account is already linked to someone.",
  );
  await user.click(screen.getByRole("button", { name: "Link account" }));
  await screen.findByRole("dialog");
  expect(screen.queryByText(/already linked to someone/)).toBeNull();
  expect(fake.client.integrations.addIdentity).toHaveBeenCalledOnce();
});

it("moves focus to the picker when a sender is no longer suggested", async () => {
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [robin],
  });
  fake.client.integrations.linkSuggestedAccount.mockRejectedValue(
    new ORPCError("NOT_SUGGESTED", { defined: true }),
  );
  const { user, dialog } = await openLink();
  const picker = await within(dialog).findByRole("combobox", {
    name: /^Account/,
  });
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: /Robin/ }));
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(
    await within(dialog).findByText(/This account is no longer suggested/),
  ).toBeVisible();
  await waitFor(() => {
    expect(picker).toHaveFocus();
  });
});

it("keeps focus on a sign-in button while it starts", async () => {
  fake.client.oauth.identityApps.mockResolvedValue({ github: "a" });
  fake.client.oauth.startIdentityLink.mockReturnValue(new Promise(() => {}));
  const { user, dialog } = await openLink();
  const button = await within(dialog).findByRole("button", {
    name: "Sign in with GitHub",
  });
  await user.click(button);
  await waitFor(() => {
    expect(button).toHaveAttribute("aria-busy", "true");
  });
  expect(button).toHaveFocus();
});

it("clears a failed removal when another action starts", async () => {
  const removal = Promise.withResolvers<undefined>();
  fake.client.integrations.removeIdentity.mockReturnValue(removal.promise);
  fake.client.integrations.people.mockResolvedValue({
    people: [person("ann", "Ann", [account()])],
  });
  showPerson();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Remove ann-codes" }),
  );
  const confirm = screen.getByRole("alertdialog");
  await user.click(
    within(confirm).getByRole("button", { name: "Remove account" }),
  );
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  await act(async () => {
    removal.reject(new Error("offline"));
    await removal.promise.catch(() => undefined);
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The account could not be removed.",
  );
  await user.click(screen.getByRole("button", { name: "Link account" }));
  await screen.findByRole("dialog");
  expect(screen.queryByText(/could not be removed/)).toBeNull();
});

it("shows equal GitLab user IDs on two instances as separate accounts with their host", async () => {
  fake.client.integrations.kinds.mockResolvedValue({
    kinds: [{ kind: "gitlab", name: "GitLab" }],
  });
  fake.client.integrations.people.mockResolvedValue({
    people: [
      person("ann", "Ann", [
        account({ kind: "gitlab", handle: "ann" }),
        account({
          kind: "gitlab",
          externalUserId: "gitlab.example.com/7",
          handle: "ann",
        }),
      ]),
    ],
  });
  showPerson();
  const cloud = await screen.findByRole("row", { name: /GitLab\.com/ });
  const own = screen.getByRole("row", { name: /GitLab, gitlab\.example\.com/ });
  expect(within(cloud).getByText("GitLab.com")).toBeVisible();
  expect(within(own).getByText("GitLab, gitlab.example.com")).toBeVisible();
  expect(
    within(cloud).getByRole("button", { name: "Remove ann" }),
  ).toBeVisible();
  await userEvent.setup().click(
    within(own).getByRole("button", {
      name: "Remove ann (gitlab.example.com)",
    }),
  );
  expect(
    screen.getByRole("alertdialog", {
      name: "Remove ann (gitlab.example.com)?",
    }),
  ).toBeVisible();
});

it("links a suggested account of a self-hosted GitLab instance", async () => {
  fake.client.integrations.kinds.mockResolvedValue({
    kinds: [{ kind: "gitlab", name: "GitLab" }],
  });
  fake.client.integrations.list.mockResolvedValue({
    integrations: [{ kind: "gitlab", serviceHost: "gitlab.example.com" }],
  });
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [{ ...robin, id: "gitlab.example.com/7", label: "Own Robin" }],
  });
  fake.client.integrations.linkSuggestedAccount.mockReturnValue(
    new Promise(() => {}),
  );
  const { user, dialog } = await openLink();
  await user.click(within(dialog).getByRole("combobox", { name: /^Service/ }));
  await user.click(
    await screen.findByRole("option", { name: "GitLab, gitlab.example.com" }),
  );
  await user.click(
    await within(dialog).findByRole("combobox", { name: /^Account/ }),
  );
  await user.click(await screen.findByRole("option", { name: /Own Robin/ }));
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  await waitFor(() => {
    expect(
      fake.client.integrations.linkSuggestedAccount.mock.calls[0]?.[0],
    ).toMatchObject({
      kind: "gitlab",
      externalUserId: "gitlab.example.com/7",
    });
  });
});

it("links a GitLab account on the chosen instance", async () => {
  fake.client.integrations.kinds.mockResolvedValue({
    kinds: [{ kind: "gitlab", name: "GitLab" }],
  });
  fake.client.integrations.list.mockResolvedValue({
    integrations: [
      { kind: "gitlab", serviceHost: null },
      { kind: "gitlab", serviceHost: "gitlab.example.com" },
      { kind: "gitlab", serviceHost: "gitlab.example.com" },
      { kind: "plane", serviceHost: "plane.example.com" },
    ],
  });
  fake.client.integrations.suggestedAccounts.mockResolvedValue({
    accounts: [
      { ...robin, id: "7", label: "Cloud Robin" },
      { ...robin, id: "gitlab.example.com/7", label: "Own Robin" },
    ],
  });
  fake.client.integrations.addIdentity.mockReturnValue(new Promise(() => {}));
  const { user, dialog } = await openLink();
  const picker = () =>
    within(dialog).findByRole("combobox", { name: /^Account/ });
  await user.click(await picker());
  expect(
    (await screen.findAllByRole("option")).map((item) => item.textContent),
  ).toEqual([expect.stringContaining("Cloud Robin")]);
  await user.keyboard("{Escape}");
  await user.click(within(dialog).getByRole("combobox", { name: /^Service/ }));
  expect(
    (await screen.findAllByRole("option")).map((item) => item.textContent),
  ).toEqual(["GitLab.com", "GitLab, gitlab.example.com"]);
  await user.click(
    screen.getByRole("option", { name: "GitLab, gitlab.example.com" }),
  );
  await user.click(await picker());
  expect(
    (await screen.findAllByRole("option")).map((item) => item.textContent),
  ).toEqual([expect.stringContaining("Own Robin")]);
  await user.keyboard("{Escape}");
  await user.click(
    within(dialog).getByRole("button", { name: "Enter an ID instead" }),
  );
  const id = within(dialog).getByLabelText("Account ID");
  await user.type(id, "ann");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  expect(within(dialog).getByText("Enter the numeric user ID.")).toBeVisible();
  expect(fake.client.integrations.addIdentity).not.toHaveBeenCalled();
  await user.clear(id);
  await user.type(id, "7");
  await user.click(within(dialog).getByRole("button", { name: "Link to me" }));
  await waitFor(() => {
    expect(fake.client.integrations.addIdentity.mock.calls[0]?.[0]).toEqual({
      kind: "gitlab",
      externalUserId: "gitlab.example.com/7",
    });
  });
});
