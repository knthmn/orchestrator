import type { Logger } from "pino";

import type { AgentExtensions } from "@/server/agents/agentExtensions";
import type { Runner } from "@/server/machines/Runner";
import type { CredentialCipher } from "@/server/models/CredentialCipher";
import type { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import type { AgentService } from "@/server/services/AgentService";
import type { AgentSessionService } from "@/server/services/AgentSessionService";
import type { DeskService } from "@/server/services/DeskService";
import type { DurableStorageService } from "@/server/services/DurableStorageService";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import type { MemoryService } from "@/server/services/MemoryService";
import type { MessageLogService } from "@/server/services/MessageLogService";
import type { ModelProvidersService } from "@/server/services/ModelProvidersService";
import type { ModelTiersService } from "@/server/services/ModelTiersService";
import type { SecretService } from "@/server/services/SecretService";
import type { SkillService } from "@/server/services/SkillService";
import type { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";
import type { TriggerScheduler } from "@/server/services/TriggerScheduler";
import type { TriggerService } from "@/server/services/TriggerService";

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
  agents: AgentService;
  agentExtensions: AgentExtensions;
  skills: SkillService;
  messageLog: MessageLogService;
  memory: MemoryService;
  runner: Runner;
  triggers: TriggerService;
  triggerScheduler: TriggerScheduler;
  secretCipher: CredentialCipher;
  secrets: SecretService;
};
