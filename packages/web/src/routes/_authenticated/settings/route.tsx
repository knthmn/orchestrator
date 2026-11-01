import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  createFileRoute,
  Link,
  type LinkProps,
  Outlet,
} from "@tanstack/react-router";

import { BaseContainer } from "@/components/ui/base-container";
import { buttonVariants } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsLayout,
});

interface SettingsPage {
  to: NonNullable<LinkProps["to"]>;
  label: MessageDescriptor;
}

const settingsPages: SettingsPage[] = [
  { to: "/settings/models", label: msg`Model providers` },
  { to: "/settings/secrets", label: msg`Secrets` },
];

function SettingsLayout() {
  const { t } = useLingui();

  return (
    <BaseContainer as="div" className="space-y-6 py-12">
      <h1 className="text-2xl font-semibold text-balance">
        <Trans>Settings</Trans>
      </h1>
      <div className="flex flex-col gap-6 md:flex-row md:gap-8">
        <nav aria-label={t`Settings`} className="md:w-48 md:shrink-0">
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {settingsPages.map((page) => (
              <li key={page.to}>
                <Link
                  to={page.to}
                  className={buttonVariants({
                    variant: "ghost",
                    className:
                      "w-full justify-start data-[status=active]:bg-muted data-[status=active]:font-medium",
                  })}
                >
                  {t(page.label)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </BaseContainer>
  );
}
