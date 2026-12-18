import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { Page, PageHeader } from "@/components/page/Page";
import { Field, FieldLabel } from "@/components/ui/field";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { TriggerKind } from "@/definitions/trigger.defn";

import {
  STARTER_HANDLER,
  TriggerForm,
  WEBHOOK_STARTER_HANDLER,
} from "./-trigger/TriggerForm";

export const Route = createFileRoute("/_authenticated/triggers/new")({
  staticData: { crumbs: staticCrumb(msg`New trigger`) },
  component: NewTriggerPage,
});

function NewTriggerPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const kindId = useId();
  const [kind, setKind] = useState<TriggerKind>("schedule");
  const [handler, setHandler] = useState(STARTER_HANDLER);
  return (
    <Page>
      <PageHeader title={<Trans>New trigger</Trans>} />
      <Field>
        <FieldLabel htmlFor={kindId}>
          <Trans>Kind</Trans>
        </FieldLabel>
        <SearchableSelect<TriggerKind>
          search={false}
          required
          label={t`Kind`}
          id={kindId}
          value={kind}
          options={[
            {
              value: "schedule",
              label: t`Schedule: wake agents at set times`,
            },
            {
              value: "webhook",
              label: t`Webhook: wake agents when a service calls an address`,
            },
          ]}
          onValueChange={(next) => {
            setKind(next);
            setHandler(
              next === "webhook" ? WEBHOOK_STARTER_HANDLER : STARTER_HANDLER,
            );
          }}
        />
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
    </Page>
  );
}
