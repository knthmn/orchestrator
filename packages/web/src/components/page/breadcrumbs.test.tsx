import { msg } from "@lingui/core/macro";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import {
  type Crumb,
  RouteBreadcrumbs,
  routeCrumbs,
  staticCrumb,
  useRouteCrumbs,
} from "./Breadcrumbs";

type Scope = { slug: string; name: string };

function RecordFlags() {
  const crumbs = useRouteCrumbs();
  return (
    <output aria-label="Record flags">
      {crumbs.map((crumb) => String(crumb.record)).join(",")}
    </output>
  );
}

function renderAt(
  path: string,
  loadScope: (slug: string) => Promise<Scope | null>,
) {
  const root = createRootRoute({
    component: () => (
      <>
        <RouteBreadcrumbs />
        <RecordFlags />
        <Outlet />
      </>
    ),
  });
  const scopes = createRoute({
    getParentRoute: () => root,
    path: "scopes",
    component: () => <Outlet />,
    staticData: { crumbs: staticCrumb(msg`Scopes`, { to: "/scopes" }) },
  });
  const scope = createRoute({
    getParentRoute: () => scopes,
    path: "$scope",
    component: () => null,
    staticData: {
      crumbs: routeCrumbs({
        query: ({ params }) => ({
          queryKey: ["scope", params["scope"]],
          queryFn: () => loadScope(params["scope"] ?? ""),
        }),
        crumbs: ({ data }): Crumb[] => [
          { label: "Root", fallback: "Root", linkOptions: { to: "/scopes" } },
          { label: data?.name, fallback: "Scope" },
        ],
      }),
    },
  });
  const plain = createRoute({
    getParentRoute: () => root,
    path: "plain",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([scopes.addChildren([scope]), plain]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

const never = () => new Promise<Scope | null>(() => undefined);

describe("RouteBreadcrumbs", () => {
  it("renders the segments of every matched route, linking all but the current page", async () => {
    renderAt("/scopes/web-shop", (slug) =>
      Promise.resolve({ slug, name: "Web Shop" }),
    );
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(nav).getAllByRole("link", { name: "Scopes" })[0],
    ).toHaveAttribute("href", "/scopes");
    expect(within(nav).getByRole("link", { name: "Root" })).toBeVisible();
    expect(await within(nav).findByText("Web Shop")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getAllByRole("listitem")).toHaveLength(3);
  });

  it("shows a skeleton with the fallback for screen readers while a name loads", async () => {
    renderAt("/scopes/web-shop", never);
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const current = within(nav).getByText("Scope");
    expect(current).toHaveClass("sr-only");
    expect(nav).not.toHaveTextContent("web-shop");
  });

  it("shows the fallback, never the route parameter, when the record fails to load", async () => {
    renderAt("/scopes/web-shop", () => Promise.reject(new Error("gone")));
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const current = await within(nav).findByText("Scope", {
      selector: "[aria-current=page]",
    });
    expect(current).toBeVisible();
    expect(nav).not.toHaveTextContent("web-shop");
  });

  it("renders the last segment as the current page even when it has a link", async () => {
    renderAt("/scopes", never);
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).queryByRole("link")).toBeNull();
    expect(within(nav).getByText("Scopes")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps only the last two segments on small screens", async () => {
    renderAt("/scopes/web-shop", (slug) =>
      Promise.resolve({ slug, name: "Web Shop" }),
    );
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    await within(nav).findByText("Web Shop");
    const items = within(nav).getAllByRole("listitem");
    expect(
      items.map((item) => item.classList.contains("max-md:hidden")),
    ).toEqual([true, false, false]);
  });

  it("marks segments from record queries as records", async () => {
    renderAt("/scopes/web-shop", never);
    expect(await screen.findByLabelText("Record flags")).toHaveTextContent(
      "false,true,true",
    );
  });

  it("renders nothing when no matched route declares segments", async () => {
    renderAt("/plain", never);
    await screen.findByText((_, element) => element?.tagName === "BODY");
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });
});
