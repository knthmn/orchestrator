import { Trans, useLingui } from "@lingui/react/macro";
import { CircleCheckIcon, CircleXIcon } from "lucide-react";

import type { ModelConnectionTestDto } from "@/definitions/modelConnection.defn";

export function TestResult({
  result,
}: {
  result: ModelConnectionTestDto | undefined;
}) {
  const { i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale, {
    maximumSignificantDigits: 2,
  });
  if (result === undefined) return <div role="status" />;

  if (result.ok) {
    const model = result.model;
    const seconds = format.format(result.durationMs / 1000);
    return (
      <div role="status" className="flex items-start gap-2 text-sm">
        <CircleCheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <Trans>
            {model} answered in {seconds} s.
          </Trans>
        </p>
      </div>
    );
  }

  const detail = result.detail;
  return (
    <div
      role="status"
      className="flex items-start gap-2 text-sm text-destructive"
    >
      <CircleXIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p>
          {result.reason === "noModel" ? (
            <Trans>There is no model to test. Add a model first.</Trans>
          ) : (
            <Trans>The model did not answer.</Trans>
          )}
        </p>
        {detail === null ? null : (
          <p className="break-words text-muted-foreground">{detail}</p>
        )}
      </div>
    </div>
  );
}
