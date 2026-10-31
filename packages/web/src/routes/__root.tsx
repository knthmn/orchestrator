import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { useEffect } from "react";

import { Toaster } from "@/components/ui/sonner";
import { getI18n } from "@/lib/lingui";

import appCss from "../globals.css?url";

interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: getI18n()._(msg`Agent Orchestrator`) },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico" },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument() {
  useEffect(() => {
    document.documentElement.setAttribute("data-hydrated", "true");
  }, []);

  const i18n = getI18n();

  return (
    <html lang={i18n.locale}>
      <head>
        <HeadContent />
      </head>
      <I18nProvider i18n={i18n}>
        <body>
          <div className="min-h-svh bg-background text-foreground">
            <Outlet />
          </div>
          <Toaster />
          <TanStackDevtools
            config={{ position: "bottom-right" }}
            plugins={[
              {
                name: "TanStack Router",
                render: <TanStackRouterDevtoolsPanel />,
              },
              {
                name: "TanStack Query",
                render: <ReactQueryDevtoolsPanel />,
              },
            ]}
          />
          <Scripts />
        </body>
      </I18nProvider>
    </html>
  );
}
