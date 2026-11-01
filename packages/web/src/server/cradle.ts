import type { Logger } from "pino";

import type { Runner } from "@/server/machines/Runner";
import type { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import type { AgentSessionService } from "@/server/services/AgentSessionService";
import type { DeskService } from "@/server/services/DeskService";
import type { DurableStorageService } from "@/server/services/DurableStorageService";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import type { ModelProvidersService } from "@/server/services/ModelProvidersService";
import type { ModelTiersService } from "@/server/services/ModelTiersService";
import type { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";

import type { Auth } from "./auth";
import type { Drizzle } from "./database/database";

export type Cradle = {
  logger: Logger;
  database: Drizzle;
  email: EmailAdapter;
  auth: Auth;
  modelCredentials: PostgresCredentialStore;
  dataDir: string;
  claudeCommand: string;
  modelProviders: ModelProvidersService;
  modelTiers: ModelTiersService;
  subscriptionSignIn: SubscriptionSignInService;
  durableStorage: DurableStorageService;
  agentSessions: AgentSessionService;
  desks: DeskService;
  runner: Runner;
};
