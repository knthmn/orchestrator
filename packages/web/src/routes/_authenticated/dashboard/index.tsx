import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { BaseContainer } from "@/components/ui/base-container";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";
import { useSignOut } from "@/lib/useSignOut";

export const Route = createFileRoute("/_authenticated/dashboard/")({
  component: DashboardPage,
});

function DashboardPage() {
  const { data } = authClient.useSession();
  const selfQuery = useQuery(orpc.self.queryOptions());
  const email = selfQuery.data?.email ?? data?.user.email;
  const signOut = useSignOut();

  return (
    <BaseContainer className="py-12">
      <Card className="border shadow-sm">
        <CardHeader>
          <CardTitle>
            <Trans>Dashboard</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-muted-foreground">
            <Trans>You are signed in successfully.</Trans>
          </p>
          <p className="text-sm">
            <Trans>
              Signed in as: <span className="font-medium">{email}</span>
            </Trans>
          </p>
          <Link
            to="/settings/models"
            className={buttonVariants({ variant: "link", className: "px-0" })}
          >
            <Trans>Model providers</Trans>
          </Link>
          <Button
            className="w-fit"
            variant="outline"
            onClick={() => {
              void signOut();
            }}
          >
            <Trans>Sign out</Trans>
          </Button>
        </CardContent>
      </Card>
    </BaseContainer>
  );
}
