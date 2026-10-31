import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { BaseContainer } from "@/components/ui/base-container";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

export const Route = createFileRoute("/_authenticated/dashboard/")({
  component: DashboardPage,
});

function DashboardPage() {
  const { data } = authClient.useSession();
  const selfQuery = useQuery(orpc.self.queryOptions());
  const email = selfQuery.data?.email ?? data?.user.email;

  return (
    <BaseContainer as="div" className="py-12">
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
        </CardContent>
      </Card>
    </BaseContainer>
  );
}
