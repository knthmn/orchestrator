import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { getI18n } from "@/lib/lingui";

import { STARTER_HANDLER, TriggerForm } from "./-trigger/TriggerForm";

export const Route = createFileRoute("/_authenticated/triggers/new")({
  component: NewTriggerPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`New trigger`) }] }),
});

function NewTriggerPage() {
  const navigate = useNavigate();
  const [handler, setHandler] = useState(STARTER_HANDLER);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
      <div className="space-y-1">
        <Link
          to="/triggers"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <Trans>Back to triggers</Trans>
        </Link>
        <h1 className="text-lg font-semibold">
          <Trans>New trigger</Trans>
        </h1>
      </div>
      <TriggerForm
        handler={handler}
        onHandlerChange={setHandler}
        onSaved={(trigger) => {
          void navigate({
            to: "/triggers/$triggerId",
            params: { triggerId: trigger.id },
          });
        }}
      />
    </div>
  );
}
