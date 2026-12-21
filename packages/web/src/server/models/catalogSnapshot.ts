import { type Api, type Model, getClientVersion } from "@earendil-works/pi-ai";

import type {
  ModelConnectionId,
  ModelCatalogStatus,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";
import { MODEL_CONNECTION_KINDS } from "@/definitions/modelConnection.defn";
import type { PoolEntry } from "@/definitions/modelPool.defn";
import { BUILTIN_SUPPLIERS } from "@/server/models/builtinSuppliers";
import { reconcileCatalog } from "@/server/models/catalogRetention";
import type {
  ClaudeCatalog,
  ClaudeCatalogRoute,
} from "@/server/models/claudeCatalog";
import type { ConnectionSpec } from "@/server/models/connectionProviders";

export type RefreshableConnection = Exclude<
  ConnectionSpec,
  { kind: "endpoint" }
>;
export type RuntimeCatalog = {
  models: Model<Api>[];
  routes: Record<string, ClaudeCatalogRoute>;
};
export type CatalogSnapshot = RuntimeCatalog & {
  checkedAt: string;
  version: string | null;
  etag: string | null;
  incomplete: string[];
  incompleteValues?: string[];
  incompleteRoutes?: ClaudeCatalog["incompleteRoutes"];
  retained: Partial<Record<ModelConnectionId, RuntimeCatalog>>;
};

export function catalogKey(spec: RefreshableConnection) {
  return `${getClientVersion()}:${spec.kind === "anthropic" ? spec.id : spec.kind}`;
}

export function effectiveCatalog(
  spec: RefreshableConnection,
  snapshot: CatalogSnapshot,
): RuntimeCatalog {
  const retained = snapshot.retained[spec.id];
  const models = new Map<string, Model<Api>>();
  if (spec.kind !== "anthropic") {
    for (const model of BUILTIN_SUPPLIERS[spec.kind].factory().getModels())
      models.set(model.id, model);
  }
  for (const model of snapshot.models) models.set(model.id, model);
  for (const model of retained?.models ?? []) models.set(model.id, model);
  return {
    models: [...models.values()],
    routes: { ...snapshot.routes, ...retained?.routes },
  };
}

export function retainReferences(
  spec: RefreshableConnection,
  previous: RuntimeCatalog,
  next: CatalogSnapshot,
  entries: PoolEntry[],
  picked: string[],
) {
  const references = new Map<string, Set<ThinkingLevel>>(
    picked.map((id) => [id, new Set()]),
  );
  for (const { target, modelId, thinkingLevel } of entries) {
    const matches =
      target.kind === "supplier"
        ? target.supplier === MODEL_CONNECTION_KINDS[spec.kind].supplier
        : target.connectionId === spec.id;
    if (!matches) continue;
    const levels = references.get(modelId) ?? new Set<ThinkingLevel>();
    levels.add(thinkingLevel);
    references.set(modelId, levels);
  }
  const bundled =
    spec.kind === "anthropic"
      ? []
      : BUILTIN_SUPPLIERS[spec.kind].factory().getModels();
  const merged = reconcileCatalog(
    previous.models,
    next.models,
    bundled,
    references,
  );
  const keep = new Set(merged.retained);
  const routes: Record<string, ClaudeCatalogRoute> = {};
  if (spec.kind === "anthropic") {
    const latest = Object.values(next.routes);
    for (const [id, prior] of Object.entries(previous.routes)) {
      if (!references.has(id)) continue;
      const current = next.routes[id];
      if (
        current &&
        (current.resolvedModel !== prior.resolvedModel ||
          current.value !== prior.value ||
          current.adaptive !== prior.adaptive ||
          current.disabled !== prior.disabled)
      )
        keep.add(id);
      if (!keep.has(id)) continue;
      const matchesPrior = (
        route: Omit<ClaudeCatalogRoute, "disabled" | "nativeToolChanges">,
      ) =>
        route.value === prior.value &&
        route.resolvedModel === prior.resolvedModel &&
        route.adaptive === prior.adaptive &&
        prior.efforts.every((e) => route.efforts.includes(e));
      const equivalent = latest.find(
        (route) => matchesPrior(route) && route.disabled === prior.disabled,
      );
      const confirmed = next.incompleteRoutes?.some(matchesPrior);
      const exact =
        prior.value === prior.resolvedModel &&
        !next.incompleteValues?.includes(prior.value) &&
        !latest.some((route) => route.value === prior.value);
      if (confirmed) {
        const restored = { ...prior };
        delete restored.unavailable;
        routes[id] = restored;
      } else {
        routes[id] =
          equivalent ?? (exact ? prior : { ...prior, unavailable: true });
      }
    }
  }
  if (!keep.size) return;
  next.retained[spec.id] = {
    models: previous.models.filter((model) => keep.has(model.id)),
    routes,
  };
}

export function catalogStatus(
  spec: RefreshableConnection,
  snapshot: CatalogSnapshot | undefined,
  error: ModelCatalogStatus["error"],
): ModelCatalogStatus {
  return {
    source: spec.kind === "anthropic" ? "claude" : "pi",
    checkedAt: snapshot?.checkedAt ?? null,
    version: snapshot?.version ?? null,
    incomplete: snapshot?.incomplete ?? [],
    retained:
      snapshot?.retained[spec.id]?.models.map((model) => model.id) ?? [],
    empty:
      snapshot !== undefined &&
      !snapshot.models.length &&
      !snapshot.incomplete.length,
    error,
  };
}
