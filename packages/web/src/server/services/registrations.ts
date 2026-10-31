import { asClass, type NameAndRegistrationPair } from "awilix";

import type { Cradle } from "@/server/cradle";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { ModelTiersService } from "@/server/services/ModelTiersService";
import { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  modelProviders: asClass(ModelProvidersService).singleton(),
  modelTiers: asClass(ModelTiersService).singleton(),
  subscriptionSignIn: asClass(SubscriptionSignInService).singleton(),
};
