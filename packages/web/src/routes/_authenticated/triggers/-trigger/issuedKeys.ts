const issuedKeys = new Map<string, string>();

export function keepIssuedKey(triggerId: string, key: string): void {
  issuedKeys.set(triggerId, key);
}

export function readIssuedKey(triggerId: string): string | undefined {
  return issuedKeys.get(triggerId);
}

export function forgetIssuedKey(triggerId: string): void {
  issuedKeys.delete(triggerId);
}
