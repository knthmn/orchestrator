import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import * as z from "zod";

import { Page, PageBackLink, PageHeader } from "@/components/page/Page";
import { Field, FieldLabel } from "@/components/ui/field";
import { OptionSelect } from "@/components/ui/option-select";
import type { TriggerKind } from "@/definitions/trigger.defn";
import { getI18n } from "@/lib/lingui";

import {
  STARTER_HANDLER,
  TriggerForm,
  WEBHOOK_STARTER_HANDLER,
} from "./-trigger/TriggerForm";

export const Route = createFileRoute("/_authenticated/triggers/new")({
  component: NewTriggerPage,
  validateSearch: z.object({ scope: z.uuid().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`New trigger`) }] }),
});

function NewTriggerPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const kindId = useId();
  const [kind, setKind] = useState<TriggerKind>("schedule");
  const [handler, setHandler] = useState(STARTER_HANDLER);
  return (
    <Page>
      <PageHeader
        above={
          <PageBackLink to="/triggers">
            <Trans>Back to triggers</Trans>
          </PageBackLink>
        }
        title={<Trans>New trigger</Trans>}
      />
      <Field>
        <FieldLabel htmlFor={kindId}>
          <Trans>Kind</Trans>
        </FieldLabel>
        <OptionSelect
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
        defaultScopeId={search.scope}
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
