import { asValue, createContainer, InjectionMode } from "awilix";

import type { Cradle } from "@/server/cradle";
import { serviceRegistrations } from "@/server/services/registrations";

export function newAgentProcess(base: Cradle) {
  const container = createContainer<Cradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  });
  container.register({
    ...serviceRegistrations,
    logger: asValue(base.logger),
    database: asValue(base.database),
    dataDir: asValue(base.dataDir),
    claudeCommand: asValue(base.claudeCommand),
    runner: asValue(base.runner),
    modelProviders: asValue(base.modelProviders),
    modelTiers: asValue(base.modelTiers),
    secretCipher: asValue(base.secretCipher),
  });
  const { cradle } = container;
  return {
    cradle,
    close: async () => {
      await cradle.agentSessions.close();
      await cradle.durableStorage.close();
    },
  };
}
