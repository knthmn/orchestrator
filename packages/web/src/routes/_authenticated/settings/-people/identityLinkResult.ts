export type IdentityLinkResult = { kind: string; error?: string | undefined };

let pending: IdentityLinkResult | undefined;

export function setIdentityLinkResult(result: IdentityLinkResult) {
  pending = result;
}

export function takeIdentityLinkResult(): IdentityLinkResult | undefined {
  const result = pending;
  pending = undefined;
  return result;
}
