import type { Models } from "@earendil-works/pi-ai";
import { eq } from "drizzle-orm";
import {
  createQuotaTracker,
  type QuotaCache,
  type QuotaTracker,
} from "pi-quota";
import { withQuota } from "pi-quota/with-quota";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { ModelQuotaListDto } from "@/definitions/modelQuota.defn";
import type { Cradle } from "@/server/cradle";
import {
  modelConnectionTable,
  modelQuotaTable,
} from "@/server/database/models.schema";
import { claudeCodeQuota } from "@/server/models/claudeCodeQuota";
import { quotaDto } from "@/server/models/quotaDto";
import { API_ID } from "@/server/vendor/pi-claude-code/model-catalog";

const QUOTA_MAX_AGE_MS = 60_000;
const PULL_TIMEOUT_MS = 10_000;

export class ModelQuotaService {
  readonly tracker: QuotaTracker;
  #wrapped: { source: Models; models: Models } | undefined;

  constructor(private deps: Cradle) {
    this.tracker = createQuotaTracker({
      cache: postgresQuotaCache(deps),
      adapters: [claudeCodeQuota],
    });
  }

  wrap(models: Models): Models {
    if (this.#wrapped?.source !== models) {
      this.#wrapped = {
        source: models,
        models: withQuota(models, this.tracker, {
          account: (model) =>
            model.api === API_ID ? model.provider : undefined,
        }),
      };
    }
    return this.#wrapped.models;
  }

  async list(): Promise<ModelQuotaListDto> {
    const models = await this.deps.modelProviders.models();
    const rows = await this.deps.database
      .select({ id: modelConnectionTable.id })
      .from(modelConnectionTable)
      .orderBy(modelConnectionTable.createdAt);
    const quotas = await Promise.all(
      rows.map(async ({ id }) => {
        const model = models.getModels(id)[0];
        if (model === undefined) return undefined;
        const authType = (await models.checkAuth(id).catch(() => undefined))
          ?.type;
        const target = {
          account: id,
          provider: id,
          model,
          ...(authType === undefined ? {} : { authType }),
          auth: () => models.getAuth(id),
        };
        if (this.tracker.adapterFor(target) !== claudeCodeQuota) {
          return undefined;
        }
        const snapshot = await this.tracker
          .get(target, {
            maxAgeMs: QUOTA_MAX_AGE_MS,
            signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
          })
          .catch((error: unknown) => {
            this.deps.logger.warn(
              { err: error, connection: id },
              "The quota of a model connection could not be read",
            );
            return this.tracker.peek(id);
          });
        return quotaDto(id, snapshot, Date.now());
      }),
    );
    return { quotas: quotas.filter((quota) => quota !== undefined) };
  }
}

function postgresQuotaCache(deps: Pick<Cradle, "database">): QuotaCache {
  return {
    async read(account) {
      const [row] = await deps.database
        .select({ entry: modelQuotaTable.entry })
        .from(modelQuotaTable)
        .where(eq(modelQuotaTable.connectionId, account as ModelConnectionId));
      return row?.entry;
    },
    async write(account, entry) {
      const connectionId = account as ModelConnectionId;
      const [connection] = await deps.database
        .select({ id: modelConnectionTable.id })
        .from(modelConnectionTable)
        .where(eq(modelConnectionTable.id, connectionId));
      if (connection === undefined) return;
      await deps.database
        .insert(modelQuotaTable)
        .values({ connectionId, entry })
        .onConflictDoUpdate({
          target: modelQuotaTable.connectionId,
          set: { entry, updatedAt: new Date() },
        });
    },
  };
}
