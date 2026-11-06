import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";

import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type { TriggerKind } from "@/definitions/trigger.defn";
import { getI18n } from "@/lib/lingui";

import {
  STARTER_HANDLER,
  TriggerForm,
  WEBHOOK_STARTER_HANDLER,
} from "./-trigger/TriggerForm";

export const Route = createFileRoute("/_authenticated/triggers/new")({
  component: NewTriggerPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`New trigger`) }] }),
});

function NewTriggerPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const kindId = useId();
  const [kind, setKind] = useState<TriggerKind>("schedule");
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
      <Field>
        <FieldLabel htmlFor={kindId}>
          <Trans>Kind</Trans>
        </FieldLabel>
        <NativeSelect
          id={kindId}
          value={kind}
          onChange={(event) => {
            const next = event.target.value as TriggerKind;
            setKind(next);
            setHandler(
              next === "webhook" ? WEBHOOK_STARTER_HANDLER : STARTER_HANDLER,
            );
          }}
        >
          <option value="schedule">{t`Schedule: wake agents at set times`}</option>
          <option value="webhook">{t`Webhook: wake agents when a service calls an address`}</option>
        </NativeSelect>
      </Field>
      <TriggerForm
        key={kind}
        triggerKind={kind}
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
