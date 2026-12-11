import { getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai";
import { eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type ModelTierListDto,
  ModelTierName,
  type ModelTierSetInput,
} from "@/definitions/modelTier.defn";
import type { Cradle } from "@/server/cradle";
import { hasPostgresErrorCode } from "@/server/database/database";
import { modelTierTable } from "@/server/database/models.schema";
import {
  TIER_PROVIDER,
  type TierModels,
  withTiers,
} from "@/server/models/tiers";

export type ModelTierSetError =
  | { type: "MODEL_NOT_FOUND" }
  | { type: "UNSUPPORTED_THINKING_LEVEL" }
  | { type: "MEDIUM_REQUIRED" };

export class ModelTiersService {
  #tiers: TierModels = {};
  #loaded: Promise<void> | undefined;
  #models: Models | undefined;
  #reloading: Promise<void> = Promise.resolve();

  constructor(private deps: Cradle) {
    deps.modelProviders.onReload(async () => {
      try {
        await this.reload();
      } catch (error) {
        this.#loaded = undefined;
        deps.logger.error({ err: error }, "The model tiers could not reload");
      }
    });
  }

  async models(): Promise<Models> {
    const providers = await this.deps.modelProviders.models();
    await this.#load();
    this.#models ??= withTiers(
      this.deps.modelQuota.wrap(providers),
      () => this.#tiers,
    );
    return this.#models;
  }

  reload(): Promise<void> {
    const next = this.#reloading
      .catch(() => undefined)
      .then(() => this.#read());
    this.#reloading = next;
    return next;
  }

  async #read(): Promise<void> {
    const rows = await this.deps.database.select().from(modelTierTable);
    const tiers: TierModels = {};
    for (const row of rows) {
      tiers[row.tier] = {
        connectionId: row.connectionId,
        modelId: row.modelId,
        thinkingLevel: row.thinkingLevel,
      };
    }
    this.#tiers = tiers;
  }

  async list(): Promise<ModelTierListDto> {
    const models = await this.models();
    return {
      tiers: ModelTierName.options.map((tier) => ({
        tier,
        model: this.#tiers[tier] ?? null,
        available: models.getModel(TIER_PROVIDER, tier) !== undefined,
      })),
    };
  }

  async set(
    input: ModelTierSetInput,
  ): Promise<Result<ModelTierListDto, ModelTierSetError>> {
    const { database } = this.deps;
    if (input.model === null) {
      if (input.tier === "medium") return err({ type: "MEDIUM_REQUIRED" });
      await database
        .delete(modelTierTable)
        .where(eq(modelTierTable.tier, input.tier));
    } else {
      const selected = input.model;
      const providers = await this.deps.modelProviders.models();
      const model = providers.getModel(selected.connectionId, selected.modelId);
      if (model === undefined) return err({ type: "MODEL_NOT_FOUND" });
      if (!getSupportedThinkingLevels(model).includes(selected.thinkingLevel)) {
        return err({ type: "UNSUPPORTED_THINKING_LEVEL" });
      }
      const values = { ...selected, updatedAt: new Date() };
      try {
        await database
          .insert(modelTierTable)
          .values({ tier: input.tier, ...values })
          .onConflictDoUpdate({ target: modelTierTable.tier, set: values });
      } catch (error) {
        if (hasPostgresErrorCode(error, "23503")) {
          return err({ type: "MODEL_NOT_FOUND" });
        }
        throw error;
      }
    }
    await this.reload();
    return ok(await this.list());
  }

  async #load(): Promise<void> {
    this.#loaded ??= this.reload().catch((error: unknown) => {
      this.#loaded = undefined;
      throw error;
    });
    await this.#loaded;
  }
}
