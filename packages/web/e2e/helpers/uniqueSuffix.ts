import { randomUUID } from "node:crypto";

export function uniqueSuffix(): string {
  return `${Date.now().toString()}-${randomUUID().slice(0, 8)}`;
}
