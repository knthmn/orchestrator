import { Trans, useLingui } from "@lingui/react/macro";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Fact } from "@/components/page/Facts";
import { Button } from "@/components/ui/button";

export function ConnectionIdFact({ id }: { id: string }) {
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
    <Fact label={<Trans>Connection ID</Trans>}>
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono text-xs" title={id}>
          {id}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Copy connection ID`}
          onClick={() => {
            navigator.clipboard.writeText(id).then(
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
      <span role="status" className="sr-only">
        {state === "copied" ? t`Copied.` : ""}
      </span>
      {state === "failed" ? (
        <span className="block text-xs text-destructive">
          <Trans>Could not copy. Select the text and copy it.</Trans>
        </span>
      ) : null}
    </Fact>
  );
}
