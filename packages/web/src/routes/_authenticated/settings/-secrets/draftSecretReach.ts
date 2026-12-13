import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";

type Scope = Pick<ScopeDto, "id" | "parentId" | "name" | "slug">;
type Secret = Pick<
  SecretDto,
  "key" | "scopeId" | "includeChildScopes" | "triggerNames"
>;

export function indexDraftScopes(scopes: Scope[]) {
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  const children = new Map<string, Scope[]>();
  for (const scope of scopes) {
    if (scope.parentId === null) continue;
    const siblings = children.get(scope.parentId);
    if (siblings) siblings.push(scope);
    else children.set(scope.parentId, [scope]);
  }
  for (const siblings of children.values())
    siblings.sort((a, b) => a.name.localeCompare(b.name));
  return { byId, children };
}

export function indexDraftSecrets(secrets: Secret[]) {
  const byKey = new Map<string, Map<string, Secret>>();
  for (const secret of secrets) {
    const byScope = byKey.get(secret.key) ?? new Map<string, Secret>();
    byScope.set(secret.scopeId, secret);
    byKey.set(secret.key, byScope);
  }
  return byKey;
}

export function draftSecretReach(
  scopes: ReturnType<typeof indexDraftScopes>,
  sameKey: Map<string, Secret> | undefined,
  ownerId: string,
  includeChildScopes: boolean,
) {
  const rows: {
    scope: Scope;
    nearer: boolean;
    eligible: boolean;
    shadowed: Secret | undefined;
  }[] = [];
  const owner = scopes.byId.get(ownerId);
  if (!owner) return rows;
  let nearest = sameKey?.get(owner.id);
  let parentId = owner.parentId;
  const ancestors = new Set([owner.id]);
  while (parentId !== null) {
    const parent = scopes.byId.get(parentId);
    if (!parent || ancestors.has(parent.id)) return rows;
    ancestors.add(parent.id);
    nearest ??= sameKey?.get(parent.id);
    parentId = parent.parentId;
  }
  const inherited =
    nearest?.scopeId !== owner.id && nearest?.includeChildScopes
      ? nearest
      : undefined;
  const stack = [{ scope: owner, nearer: false }];
  for (let next = stack.pop(); next; next = stack.pop()) {
    const { scope, nearer } = next;
    rows.push({
      scope,
      nearer,
      eligible: scope.id === ownerId || includeChildScopes,
      shadowed: nearer ? undefined : inherited,
    });
    const children = scopes.children.get(scope.id);
    if (!children) continue;
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];
      if (child)
        stack.push({
          scope: child,
          nearer: nearer || sameKey?.has(child.id) === true,
        });
    }
  }
  return rows;
}
