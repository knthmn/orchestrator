import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PauseIcon, PlayIcon } from "lucide-react";

import { InlineError } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
import { waitsForResume } from "@/lib/triggerSchedule";

export function TriggerState({ trigger }: { trigger: TriggerDto }) {
  return trigger.failing ? (
    <StateIndicator state="failed">
      <Trans>Failing</Trans>
    </StateIndicator>
  ) : trigger.paused ? (
    <StateIndicator state="quiet">
      <Trans>Paused</Trans>
    </StateIndicator>
  ) : trigger.done ? (
    <StateIndicator state="quiet">
      <Trans>Done</Trans>
    </StateIndicator>
  ) : (
    <StateIndicator state="quiet">
      <Trans>Active</Trans>
    </StateIndicator>
  );
}

export function TriggerToggle({
  trigger,
  size = "sm",
}: {
  trigger: TriggerDto;
  size?: "sm" | "default";
}) {
  const { t } = useLingui();
  const client = useQueryClient();
  const onSettled = async () => {
    await client.invalidateQueries({ queryKey: orpc.triggers.key() });
  };
  const pause = useMutation(orpc.triggers.pause.mutationOptions({ onSettled }));
  const resume = useMutation(
    orpc.triggers.resume.mutationOptions({ onSettled }),
  );
  const name = trigger.name;
  const shouldResume = trigger.paused || waitsForResume(trigger);
  const mutation = shouldResume ? resume : pause;
  const act = () => {
    mutation.mutate({ triggerId: trigger.id });
  };
  if (trigger.done && !trigger.paused) return null;
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        size={size}
        className="pointer-coarse:h-11"
        aria-label={shouldResume ? t`Resume ${name}` : t`Pause ${name}`}
        isPending={mutation.isPending}
        onClick={act}
      >
        {shouldResume ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
        {shouldResume ? <Trans>Resume</Trans> : <Trans>Pause</Trans>}
      </Button>
      {mutation.isError ? (
        <InlineError
          message={
            shouldResume
              ? t`The trigger could not be resumed.`
              : t`The trigger could not be paused.`
          }
          onRetry={act}
          isRetrying={mutation.isPending}
        />
      ) : null}
    </div>
  );
}
