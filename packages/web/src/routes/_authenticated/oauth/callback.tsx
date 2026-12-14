import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import * as z from "zod";

import { StateIndicator } from "@/components/page/StateIndicator";
import { buttonVariants } from "@/components/ui/button";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

export const Route = createFileRoute("/_authenticated/oauth/callback")({
  component: OAuthCallbackPage,
  validateSearch: z.object({
    state: z.string().max(200).optional().catch(undefined),
    code: z.string().max(4096).optional().catch(undefined),
    error: z.string().max(200).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Linking account`) }] }),
});

function OAuthCallbackPage() {
  const initial = Route.useSearch();
  const [search] = useState(initial);
  const navigate = Route.useNavigate();
  const started = useRef(false);
  const complete = useMutation({
    ...orpc.oauth.completeLink.mutationOptions({
      onSuccess: ({ integrationId }) =>
        navigate({
          to: "/settings/integrations/$integrationId",
          params: { integrationId },
          replace: true,
        }),
    }),
    retry: false,
  });
  useEffect(() => {
    if (started.current || search.state === undefined) return;
    started.current = true;
    void navigate({ to: "/oauth/callback", search: {}, replace: true });
    complete.mutate({
      state: search.state,
      ...(search.code === undefined ? {} : { code: search.code }),
      ...(search.error === undefined ? {} : { error: search.error }),
    });
  }, [complete, navigate, search]);
  const failure =
    complete.isError &&
    isDefinedError(complete.error) &&
    complete.error.code === "LINK_FAILED"
      ? complete.error.data
      : undefined;
  const failed = complete.isError || search.state === undefined;
  return (
    <div className="mx-auto max-w-md space-y-4 py-16">
      {failed ? (
        <>
          <h1 className="text-title">
            <Trans>The account was not linked</Trans>
          </h1>
          <p role="alert" className="text-sm">
            {failure?.message ?? (
              <Trans>The sign-in did not finish. Start again.</Trans>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {failure?.integrationId ? (
              <Link
                to="/settings/integrations/$integrationId"
                params={{ integrationId: failure.integrationId }}
                className={buttonVariants()}
              >
                <Trans>Back to the connection</Trans>
              </Link>
            ) : (
              <Link to="/settings/integrations" className={buttonVariants()}>
                <Trans>Back to integrations</Trans>
              </Link>
            )}
          </div>
        </>
      ) : (
        <>
          <h1 className="text-title">
            <Trans>Linking your account</Trans>
          </h1>
          <div role="status">
            <StateIndicator state="working">
              <Trans>Finishing sign-in</Trans>
            </StateIndicator>
          </div>
        </>
      )}
    </div>
  );
}
