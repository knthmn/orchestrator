import { useLingui } from "@lingui/react/macro";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

export function CopyValue({ label, value }: { label: string; value: string }) {
  const { t } = useLingui();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timeout = setTimeout(() => {
      setState("idle");
    }, 2000);
    return () => {
      clearTimeout(timeout);
    };
  }, [state]);
  return (
    <div className="min-w-0">
      <span className="flex min-w-0 items-center gap-1">
        <code className="min-w-0 text-xs break-all">{value}</code>
        <Button
          variant="ghost"
          size="icon-xs"
          className="pointer-coarse:size-11"
          aria-label={t`Copy ${label}`}
          onClick={() => {
            Promise.resolve()
              .then(() => navigator.clipboard.writeText(value))
              .then(
                () => {
                  setState("copied");
                },
                () => {
                  setState("failed");
                },
              );
          }}
        >
          {state === "copied" ? (
            <CheckIcon aria-hidden />
          ) : (
            <CopyIcon aria-hidden />
          )}
        </Button>
      </span>
      <span
        role="status"
        className={
          state === "failed" ? "block text-xs text-destructive" : "sr-only"
        }
      >
        {state === "copied"
          ? t`Copied.`
          : state === "failed"
            ? t`Could not copy. Select the text and copy it.`
            : ""}
      </span>
    </div>
  );
}
