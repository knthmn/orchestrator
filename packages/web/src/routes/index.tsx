import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Link } from "@tanstack/react-router";

import { BaseContainer } from "@/components/ui/base-container";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/authClient";

export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage() {
  const { t } = useLingui();
  const { data: session } = authClient.useSession();
  const ctaHref = session ? "/dashboard" : "/signin";
  const ctaLabel = session ? t`Go to Dashboard` : t`Sign in`;

  return (
    <BaseContainer className="flex min-h-svh items-center justify-center py-12">
      <Card className="w-full max-w-2xl border shadow-sm">
        <CardHeader>
          <CardTitle className="text-3xl">
            <Trans>Agent Orchestrator</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <p className="text-muted-foreground">
            <Trans>
              A minimal TanStack Start template with sign-in and an
              authenticated dashboard.
            </Trans>
          </p>
          <Link to={ctaHref} className={buttonVariants({ size: "lg" })}>
            {ctaLabel}
          </Link>
        </CardContent>
      </Card>
    </BaseContainer>
  );
}
