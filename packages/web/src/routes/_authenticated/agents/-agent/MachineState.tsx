import { Trans } from "@lingui/react/macro";

import type { AgentMachineDto } from "@/definitions/agent.defn";

export function MachineState({ state }: Pick<AgentMachineDto, "state">) {
  switch (state) {
    case "queued":
      return <Trans>Queued</Trans>;
    case "starting":
      return <Trans>Starting</Trans>;
    case "on":
      return <Trans>On</Trans>;
    case "saving":
      return <Trans>Saving</Trans>;
    case "off":
      return <Trans>Off</Trans>;
  }
}
