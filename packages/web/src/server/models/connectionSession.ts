import { randomUUID } from "node:crypto";

import {
  cleanupSessionResources,
  registerSessionResourceCleanup,
} from "@earendil-works/pi-ai/session-resources";

type Authentication = {
  apiKey: string;
  sessionId: string;
};

type Owner = {
  connections: Map<string, Authentication>;
  aliases: Set<string>;
};

const owners = new Map<string, Owner>();

registerSessionResourceCleanup((sessionId) => {
  if (sessionId === undefined) {
    owners.clear();
    return;
  }
  const owner = owners.get(sessionId);
  if (owner === undefined) return;
  owners.delete(sessionId);
  const errors: unknown[] = [];
  for (const alias of owner.aliases) {
    try {
      cleanupSessionResources(alias);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, "Connection session cleanup failed");
  }
});

export function connectionSession(
  ownerId: string | undefined,
  connectionId: string,
  apiKey: string | undefined,
): string | undefined {
  if (ownerId === undefined || apiKey === undefined) return undefined;
  let owner = owners.get(ownerId);
  if (owner === undefined) {
    owner = { connections: new Map(), aliases: new Set() };
    owners.set(ownerId, owner);
  }
  let authentication = owner.connections.get(connectionId);
  if (authentication?.apiKey !== apiKey) {
    authentication = { apiKey, sessionId: randomUUID() };
    owner.connections.set(connectionId, authentication);
    owner.aliases.add(authentication.sessionId);
  }
  return authentication.sessionId;
}
