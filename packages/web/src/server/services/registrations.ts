import { asClass, type NameAndRegistrationPair } from "awilix";

import type { Cradle } from "@/server/cradle";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  modelProviders: asClass(ModelProvidersService).singleton(),
  subscriptionSignIn: asClass(SubscriptionSignInService).singleton(),
};
