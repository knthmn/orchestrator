import { asClass, type NameAndRegistrationPair } from "awilix";

import type { Cradle } from "@/server/cradle";
import { AgentSessionService } from "@/server/services/AgentSessionService";
import { DeskService } from "@/server/services/DeskService";
import { DurableStorageService } from "@/server/services/DurableStorageService";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { ModelTiersService } from "@/server/services/ModelTiersService";
import { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  modelProviders: asClass(ModelProvidersService).singleton(),
  modelTiers: asClass(ModelTiersService).singleton(),
  subscriptionSignIn: asClass(SubscriptionSignInService).singleton(),
  durableStorage: asClass(DurableStorageService).singleton(),
  agentSessions: asClass(AgentSessionService).singleton(),
  desks: asClass(DeskService).singleton(),
};
