import { useLingui } from "@lingui/react/macro";

import {
  MODEL_CONNECTION_KINDS,
  MODEL_SUPPLIERS,
  type ModelConnectionDto,
} from "@/definitions/modelConnection.defn";
import type { PoolEntry, PoolEntryTarget } from "@/definitions/modelPool.defn";
import { useThinkingLevelName } from "@/hooks/useThinkingLevelName";

export function targetConnections(
  connections: readonly ModelConnectionDto[],
  target: PoolEntryTarget,
): ModelConnectionDto[] {
  return connections.filter((item) =>
    target.kind === "connection"
      ? item.id === target.connectionId
      : MODEL_CONNECTION_KINDS[item.kind].supplier === target.supplier,
  );
}

export function usePoolEntryLabels(connections: readonly ModelConnectionDto[]) {
  const { t } = useLingui();
  const thinkingLevelName = useThinkingLevelName();

  const targetName = (target: PoolEntryTarget): string => {
    if (target.kind === "supplier") {
      const brand = MODEL_SUPPLIERS[target.supplier].brand;
      return t`Any ${brand} connection`;
    }
    return (
      connections.find((item) => item.id === target.connectionId)?.name ??
      target.connectionId
    );
  };

  const modelName = (entry: PoolEntry): string => {
    for (const connection of targetConnections(connections, entry.target)) {
      const model = connection.models.find((item) => item.id === entry.modelId);
      if (model !== undefined) return model.name;
    }
    return entry.modelId;
  };

  return { targetName, modelName, thinkingLevelName };
}
