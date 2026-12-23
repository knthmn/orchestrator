import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import type { ProposedSecretDraft } from "./secretDraft";

export function ProposedSecretField({
  fieldId,
  secret,
  hasShared,
  describedBy,
  onChange,
}: {
  fieldId: string;
  secret: ProposedSecretDraft;
  hasShared: boolean;
  describedBy: string | undefined;
  onChange: (secret: ProposedSecretDraft) => void;
}) {
  const { t } = useLingui();
  const { name, isShared } = secret;
  const toggle = (next: boolean) => {
    onChange({ ...secret, isShared: next, value: "" });
    if (!next)
      requestAnimationFrame(() => {
        document.getElementById(fieldId)?.focus();
      });
  };
  return (
    <div className="space-y-2 text-sm">
      <div className="text-xs">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono break-all">{name}</span>
          <span className="text-muted-foreground">
            {isShared ? (
              <Trans>Uses the shared secret</Trans>
            ) : (
              <Trans>Value required</Trans>
            )}
          </span>
        </p>
        {secret.description === "" ? null : (
          <p className="break-words text-muted-foreground">
            {secret.description}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isShared ? null : (
          <Input
            id={fieldId}
            type="password"
            aria-label={t`Value of ${name}`}
            aria-invalid={describedBy === undefined ? undefined : true}
            aria-describedby={describedBy}
            placeholder={t`Value`}
            autoComplete="new-password"
            className="h-9 min-w-0 flex-1 basis-48"
            value={secret.value}
            onChange={(event) => {
              onChange({ ...secret, value: event.target.value });
            }}
          />
        )}
        {isShared || hasShared ? (
          <Button
            id={isShared ? fieldId : undefined}
            aria-describedby={isShared ? describedBy : undefined}
            variant="ghost"
            size="sm"
            className={isShared ? "-ms-2.5" : "max-sm:-ms-2.5 sm:-me-2.5"}
            onClick={() => {
              toggle(!isShared);
            }}
          >
            {isShared ? (
              <Trans>Enter a value instead</Trans>
            ) : (
              <Trans>Use the shared secret instead</Trans>
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
