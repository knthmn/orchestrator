import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  linkOptions,
  Outlet,
  RouterProvider,
  useParams,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { type BreadcrumbRendererProps, RouteBreadcrumbs } from "./Breadcrumbs";

function ScopeCrumb({ render }: BreadcrumbRendererProps): ReactNode {
  const slug = useParams({
    strict: false,
    select: (params: Record<string, string | undefined>) => params["scope"],
  });
  return render({ label: `Scope ${slug ?? ""}` });
}

function renderAt(path: string) {
  const root = createRootRoute({
    component: () => (
      <>
        <RouteBreadcrumbs />
        <Outlet />
      </>
    ),
  });
  const scopes = createRoute({
    getParentRoute: () => root,
    path: "scopes",
    component: () => <Outlet />,
    staticData: {
      Breadcrumb: ({ render }: BreadcrumbRendererProps) =>
        render({
          label: "Scopes",
          linkOptions: linkOptions({ to: "/scopes" }),
        }),
    },
  });
  const scope = createRoute({
    getParentRoute: () => scopes,
    path: "$scope",
    component: () => null,
    staticData: {
      Breadcrumb: ScopeCrumb,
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
  return render(
    <ComponentTestingProvider>
      <RouterProvider router={router as never} />
    </ComponentTestingProvider>,
  );
}

describe("RouteBreadcrumbs", () => {
  it("renders the crumbs that the matched routes declare, linking all but the current page", async () => {
    renderAt("/scopes/web-shop");
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).getByRole("link", { name: "Scopes" })).toHaveAttribute(
      "href",
      "/scopes",
    );
    const current = within(nav).getByText("Scope web-shop");
    expect(current).toHaveAttribute("aria-current", "page");
    expect(within(nav).getAllByRole("listitem")).toHaveLength(2);
  });

  it("renders the last crumb as the current page even when it has a link", async () => {
    renderAt("/scopes");
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).queryByRole("link")).toBeNull();
    expect(within(nav).getByText("Scopes")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("renders nothing when no matched route declares a crumb", async () => {
    renderAt("/plain");
    await screen.findByText((_, element) => element?.tagName === "BODY");
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });
});
