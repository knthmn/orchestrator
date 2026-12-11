import * as z from "zod";

import {
  ModelConnectionId,
  ModelSupplier,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";

export const POOL_NAME_MAX_LENGTH = 40;
export const POOL_ENTRIES_MAX = 10;
export const DEFAULT_POOL_NAME = "Default";

export const ModelPoolId = z.uuid();
export type ModelPoolId = z.infer<typeof ModelPoolId>;

export const ModelPoolName = z
  .string()
  .trim()
  .min(1)
  .max(POOL_NAME_MAX_LENGTH)
  .regex(/^[^\r\n]*$/);

export const PoolEntryTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("connection"), connectionId: ModelConnectionId }),
  z.object({ kind: z.literal("supplier"), supplier: ModelSupplier }),
]);
export type PoolEntryTarget = z.infer<typeof PoolEntryTarget>;

export const PoolEntry = z.object({
  target: PoolEntryTarget,
  modelId: z.string().min(1).max(200),
  thinkingLevel: ThinkingLevel,
});
export type PoolEntry = z.infer<typeof PoolEntry>;

export const ModelPoolDto = z.object({
  id: ModelPoolId,
  name: z.string(),
  isDefault: z.boolean(),
  entries: z.array(PoolEntry),
  available: z.boolean(),
  agentCount: z.number(),
});
export type ModelPoolDto = z.infer<typeof ModelPoolDto>;

export const ModelPoolListDto = z.object({
  pools: z.array(ModelPoolDto),
});
export type ModelPoolListDto = z.infer<typeof ModelPoolListDto>;

export const ModelPoolSaveInput = z.object({
  name: ModelPoolName,
  entries: z.array(PoolEntry).min(1).max(POOL_ENTRIES_MAX),
});
export type ModelPoolSaveInput = z.infer<typeof ModelPoolSaveInput>;

export const ModelPoolRef = z.object({ id: ModelPoolId });
export type ModelPoolRef = z.infer<typeof ModelPoolRef>;

export const ModelPoolUpdateInput = ModelPoolRef.extend(
  ModelPoolSaveInput.shape,
);
export type ModelPoolUpdateInput = z.infer<typeof ModelPoolUpdateInput>;
