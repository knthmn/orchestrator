import type { ModelPoolDto } from "@/definitions/modelPool.defn";

export const POOL_IDS = {
  small: "00000000-0000-4000-8000-0000000000a1",
  medium: "00000000-0000-4000-8000-0000000000a2",
  large: "00000000-0000-4000-8000-0000000000a3",
} as const;

export const TEST_POOLS: ModelPoolDto[] = (
  [
    ["Large", POOL_IDS.large],
    ["Medium", POOL_IDS.medium],
    ["Small", POOL_IDS.small],
  ] as const
).map(([name, id]) => ({
  id,
  name,
  isDefault: id === POOL_IDS.medium,
  entries: [],
  available: true,
  agentCount: 0,
}));
