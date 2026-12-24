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
import { AttentionService } from "@/server/services/AttentionService";
import { CiDeliveryService } from "@/server/services/CiDeliveryService";
import { DeskService } from "@/server/services/DeskService";
import { DocsService } from "@/server/services/DocsService";
import { DurableStorageService } from "@/server/services/DurableStorageService";
import { GmailInboundService } from "@/server/services/GmailInboundService";
import { IntegrationCliService } from "@/server/services/IntegrationCliService";
import { IntegrationEventService } from "@/server/services/IntegrationEventService";
import { IntegrationService } from "@/server/services/IntegrationService";
import { MetricsImportService } from "@/server/services/MetricsImportService";
import { MetricsRepository } from "@/server/services/MetricsRepository";
import { MetricsSampler } from "@/server/services/MetricsSampler";
import { MetricsService } from "@/server/services/MetricsService";
import { ModelCatalogService } from "@/server/services/ModelCatalogService";
import { ModelPoolsService } from "@/server/services/ModelPoolsService";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { ModelQuotaService } from "@/server/services/ModelQuotaService";
import { MonitoringService } from "@/server/services/MonitoringService";
import { OAuthService } from "@/server/services/OAuthService";
import { OrganizationService } from "@/server/services/OrganizationService";
import { PeopleService } from "@/server/services/PeopleService";
import { ReminderService } from "@/server/services/ReminderService";
import { ScopeService } from "@/server/services/ScopeService";
import { SecretService } from "@/server/services/SecretService";
import { SkillService } from "@/server/services/SkillService";
import { SubagentUsageService } from "@/server/services/SubagentUsageService";
import { SubscriptionSignInService } from "@/server/services/SubscriptionSignInService";
import { TriggerScheduler } from "@/server/services/TriggerScheduler";
import { TriggerService } from "@/server/services/TriggerService";
import { WebhookService } from "@/server/services/WebhookService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  monitoring: asClass(MonitoringService).singleton(),
  metricsRepository: asClass(MetricsRepository).singleton(),
  metrics: asClass(MetricsService).singleton(),
  metricsSampler: asClass(MetricsSampler).singleton(),
  metricsImport: asClass(MetricsImportService).singleton(),
  modelCatalog: asClass(ModelCatalogService).singleton(),
  modelProviders: asClass(ModelProvidersService).singleton(),
  modelPools: asClass(ModelPoolsService).singleton(),
  modelQuota: asClass(ModelQuotaService).singleton(),
  subagentUsage: asClass(SubagentUsageService).singleton(),
  subscriptionSignIn: asClass(SubscriptionSignInService).singleton(),
  durableStorage: asFunction(
    (deps: Cradle) =>
      new DurableStorageService(deps, {
        onEntryAppended: deps.metricsImport.enqueueEntry,
      }),
  ).singleton(),
  agentSessions: asClass(AgentSessionService).singleton(),
  desks: asClass(DeskService).singleton(),
  attachments: asClass(AttachmentService).singleton(),
  docs: asClass(DocsService).singleton(),
  integrationClis: asClass(IntegrationCliService).singleton(),
  attention: asClass(AttentionService).singleton(),
  organization: asClass(OrganizationService).singleton(),
  scopes: asClass(ScopeService).singleton(),
  agents: asClass(AgentService).singleton(),
  agentExtensions: asFunction(createAgentExtensions).singleton(),
  secrets: asClass(SecretService).singleton(),
  reminders: asClass(ReminderService).singleton(),
  triggers: asClass(TriggerService).singleton(),
  triggerScheduler: asClass(TriggerScheduler).singleton(),
  skills: asClass(SkillService).singleton(),
  webhooks: asClass(WebhookService).singleton(),
  integrationKinds: asValue(checkKinds(builtInKinds)),
  integrations: asClass(IntegrationService).singleton(),
  ciDelivery: asClass(CiDeliveryService).singleton(),
  oauth: asClass(OAuthService).singleton(),
  gmailInbound: asClass(GmailInboundService).singleton(),
  integrationEvents: asClass(IntegrationEventService).singleton(),
  people: asClass(PeopleService).singleton(),
};
