import {
  asClass,
  asFunction,
  asValue,
  type NameAndRegistrationPair,
} from "awilix";

import { createAgentExtensions } from "@/server/agents/agentExtensions";
import type { Cradle } from "@/server/cradle";
import { builtInKinds, checkKinds } from "@/server/integrations/kinds";
import { AgentService } from "@/server/services/AgentService";
import { AgentSessionService } from "@/server/services/AgentSessionService";
import { AttachmentService } from "@/server/services/AttachmentService";
import { DeskService } from "@/server/services/DeskService";
import { DocsService } from "@/server/services/DocsService";
import { DurableStorageService } from "@/server/services/DurableStorageService";
import { IntegrationService } from "@/server/services/IntegrationService";
import { MemoryService } from "@/server/services/MemoryService";
import { MessageLogService } from "@/server/services/MessageLogService";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { ModelTiersService } from "@/server/services/ModelTiersService";
import { PeopleMessageService } from "@/server/services/PeopleMessageService";
import { QuestionService } from "@/server/services/QuestionService";
import { ScopeService } from "@/server/services/ScopeService";
import { SecretService } from "@/server/services/SecretService";
import { SkillService } from "@/server/services/SkillService";
import { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";
import { TriggerScheduler } from "@/server/services/TriggerScheduler";
import { TriggerService } from "@/server/services/TriggerService";
import { WebhookService } from "@/server/services/WebhookService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  modelProviders: asClass(ModelProvidersService).singleton(),
  modelTiers: asClass(ModelTiersService).singleton(),
  subscriptionSignIn: asClass(SubscriptionSignInService).singleton(),
  durableStorage: asClass(DurableStorageService).singleton(),
  agentSessions: asClass(AgentSessionService).singleton(),
  desks: asClass(DeskService).singleton(),
  attachments: asClass(AttachmentService).singleton(),
  docs: asClass(DocsService).singleton(),
  peopleMessages: asClass(PeopleMessageService).singleton(),
  questions: asClass(QuestionService).singleton(),
  scopes: asClass(ScopeService).singleton(),
  agents: asClass(AgentService).singleton(),
  agentExtensions: asFunction(createAgentExtensions).singleton(),
  messageLog: asClass(MessageLogService).singleton(),
  memory: asClass(MemoryService).singleton(),
  secrets: asClass(SecretService).singleton(),
  triggers: asClass(TriggerService).singleton(),
  triggerScheduler: asClass(TriggerScheduler).singleton(),
  skills: asClass(SkillService).singleton(),
  webhooks: asClass(WebhookService).singleton(),
  integrationKinds: asValue(checkKinds(builtInKinds)),
  integrations: asClass(IntegrationService).singleton(),
};
