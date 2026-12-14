import { setupI18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  HeadContent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { type Crumb, routeCrumbs, staticCrumb } from "./Breadcrumbs";
import { crumbsTitle, RouteTitle, withAppName } from "./PageTitle";

const fixed = (label: string) => ({ label, fallback: label, record: false });
const record = (label: string | undefined, fallback: string) => ({
  label,
  fallback,
  record: true,
});

describe("crumbsTitle", () => {
  it("names a top-level page alone", () => {
    expect(crumbsTitle([fixed("Agents")])).toBe("Agents");
  });

  it("pairs a section page with its section", () => {
    expect(crumbsTitle([fixed("Settings"), fixed("Model providers")])).toBe(
      "Model providers - Settings",
    );
  });

  it("pairs a record with the nearest list, skipping record ancestors", () => {
    expect(
      crumbsTitle([
        fixed("Scopes"),
        record("Organization", "Scope"),
        record("Web Shop", "Scope"),
        record("Checkout", "Scope"),
      ]),
    ).toBe("Checkout - Scopes");
    expect(
      crumbsTitle([
        fixed("Settings"),
        fixed("Integrations"),
        record("Team GitHub", "Connection"),
      ]),
    ).toBe("Team GitHub - Integrations");
  });

  it("uses the fallback noun while a name loads", () => {
    expect(crumbsTitle([fixed("Agents"), record(undefined, "Agent")])).toBe(
      "Agent - Agents",
    );
  });

  it("has no title without segments", () => {
    expect(crumbsTitle([])).toBeUndefined();
  });
});

describe("withAppName", () => {
  const i18n = setupI18n({ locale: "en", messages: { en: {} } });

  it("appends the app name after a pipe", () => {
    expect(withAppName(i18n, "Agents")).toBe("Agents | Agent Orchestrator");
  });

  it("shows the app name alone without a title", () => {
    expect(withAppName(i18n, undefined)).toBe("Agent Orchestrator");
  });
});

type Agent = { id: string; name: string };

function renderAt(path: string, loadAgent: (id: string) => Promise<Agent>) {
  const scopesList = createRoute({
    getParentRoute: () => root,
    path: "scopes",
    component: () => (
      <>
        <RouteTitle />
        <Outlet />
      </>
    ),
    staticData: { crumbs: staticCrumb(msg`Scopes`, { to: "/scopes" }) },
  });
  const scope = createRoute({
    getParentRoute: () => scopesList,
    path: "$scope",
    component: () => null,
    staticData: {
      crumbs: routeCrumbs({
        query: () => ({
          queryKey: ["scopes"],
          queryFn: () => Promise.resolve(["Organization", "Web Shop"]),
        }),
        crumbs: ({ data }): Crumb[] =>
          (data ?? [undefined]).map((name) => ({
            label: name,
            fallback: "Scope",
          })),
      }),
    },
  });
  const root = createRootRoute({
    head: () => ({ meta: [{ title: "Agent Orchestrator" }] }),
    component: () => (
      <>
        <HeadContent />
        <Outlet />
      </>
    ),
  });
  const agents = createRoute({
    getParentRoute: () => root,
    path: "agents",
    component: () => (
      <>
        <RouteTitle />
        <Outlet />
      </>
    ),
    staticData: { crumbs: staticCrumb(msg`Agents`, { to: "/agents" }) },
  });
  const agent = createRoute({
    getParentRoute: () => agents,
    path: "$agentId",
    component: () => null,
    staticData: {
      crumbs: routeCrumbs({
        query: ({ params }) => ({
          queryKey: ["agent", params["agentId"]],
          queryFn: () => loadAgent(params["agentId"] ?? ""),
        }),
        crumbs: ({ data }): Crumb[] => [
          { label: data?.name, fallback: "Agent" },
        ],
      }),
    },
  });
  const plain = createRoute({
    getParentRoute: () => root,
    path: "plain",
    component: () => <RouteTitle />,
  });
  const titled = createRoute({
    getParentRoute: () => root,
    path: "titled",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      agents.addChildren([agent]),
      scopesList.addChildren([scope]),
      plain,
      titled,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  return { router, queryClient };
}

const never = () => new Promise<Agent>(() => undefined);

describe("RouteTitle", () => {
  it("pairs a nested record with its list, not its parent record", async () => {
    renderAt("/scopes/web-shop", never);
    await waitFor(() => {
      expect(document.title).toBe("Web Shop - Scopes | Agent Orchestrator");
    });
  });

  it("resets the title when leaving pages that set it", async () => {
    const { router } = renderAt("/agents/a1", (id) =>
      Promise.resolve({ id, name: "Web Shop Manager" }),
    );
    await waitFor(() => {
      expect(document.title).toBe(
        "Web Shop Manager - Agents | Agent Orchestrator",
      );
    });
    await router.navigate({ to: "/titled" as never });
    await waitFor(() => {
      expect(document.title).toBe("Agent Orchestrator");
    });
  });

  it("names the record and its list, and follows a rename", async () => {
    const { queryClient } = renderAt("/agents/a1", (id) =>
      Promise.resolve({ id, name: "Web Shop Manager" }),
    );
    await waitFor(() => {
      expect(document.title).toBe(
        "Web Shop Manager - Agents | Agent Orchestrator",
      );
    });
    queryClient.setQueryData(["agent", "a1"], { id: "a1", name: "Checkout" });
    await waitFor(() => {
      expect(document.title).toBe("Checkout - Agents | Agent Orchestrator");
    });
  });

  it("shows the fallback noun, never the route parameter, while loading", async () => {
    renderAt("/agents/a1", never);
    await waitFor(() => {
      expect(document.title).toBe("Agent - Agents | Agent Orchestrator");
    });
  });

  it("shows the fallback noun when the record fails to load", async () => {
    renderAt("/agents/a1", () => Promise.reject(new Error("gone")));
    await waitFor(() => {
      expect(document.title).toBe("Agent - Agents | Agent Orchestrator");
    });
  });

  it("updates on navigation and shows the app name alone without segments", async () => {
    const { router } = renderAt("/agents", never);
    await waitFor(() => {
      expect(document.title).toBe("Agents | Agent Orchestrator");
    });
    await router.navigate({ to: "/plain" as never });
    await waitFor(() => {
      expect(document.title).toBe("Agent Orchestrator");
    });
  });
});
