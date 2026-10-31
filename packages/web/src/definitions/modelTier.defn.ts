import * as z from "zod";

import {
  ModelConnectionId,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";

export const ModelTierName = z.enum(["small", "medium", "large"]);
export type ModelTierName = z.infer<typeof ModelTierName>;

export const TierModel = z.object({
  connectionId: ModelConnectionId,
  modelId: z.string().min(1).max(200),
  thinkingLevel: ThinkingLevel,
});
export type TierModel = z.infer<typeof TierModel>;

export const ModelTierDto = z.object({
  tier: ModelTierName,
  model: TierModel.nullable(),
  available: z.boolean(),
});
export type ModelTierDto = z.infer<typeof ModelTierDto>;

export const ModelTierListDto = z.object({
  tiers: z.array(ModelTierDto),
});
export type ModelTierListDto = z.infer<typeof ModelTierListDto>;

export const ModelTierSetInput = z.object({
  tier: ModelTierName,
  model: TierModel.nullable(),
});
export type ModelTierSetInput = z.infer<typeof ModelTierSetInput>;
