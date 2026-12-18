import type { ScopeDto } from "@/definitions/scope.defn";

export function sortedScopes<T extends Pick<ScopeDto, "name">>(
  scopes: readonly T[],
): T[] {
  return scopes.toSorted((a, b) => a.name.localeCompare(b.name));
}

export function scopeIdsForSlugs(
  scopes: Pick<ScopeDto, "id" | "slug">[],
  slugs: readonly string[],
): string[] {
  const ids = new Map(scopes.map((scope) => [scope.slug, scope.id]));
  return slugs.flatMap((slug) => {
    const id = ids.get(slug);
    return id === undefined ? [] : [id];
  });
}

export function scopeSlugList(
  scopes: Pick<ScopeDto, "id" | "slug">[],
  ids: readonly string[],
): string[] {
  const slugs = new Map(scopes.map((scope) => [scope.id, scope.slug]));
  return ids.flatMap((id) => {
    const slug = slugs.get(id);
    return slug === undefined ? [] : [slug];
  });
}

export function scopeFilterIds(
  scopes: Pick<ScopeDto, "id" | "slug">[],
  slugs: readonly string[] | undefined,
): Set<string> | undefined {
  if (slugs === undefined || slugs.length === 0) return undefined;
  return new Set(scopeIdsForSlugs(scopes, slugs));
}

export function scopeSlugs(
  scopes: { id: string; slug: string }[],
): Map<string, string> {
  return new Map(scopes.map((scope) => [scope.id, scope.slug]));
}
