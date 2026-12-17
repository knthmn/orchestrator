import { defineRelations } from "drizzle-orm";

import { agentTable } from "./agent.schema";
import {
  attachmentTable,
  deskMessageAttachmentTable,
} from "./attachment.schema";
import {
  accountTable,
  rateLimitTable,
  sessionTable,
  userTable,
  verificationTable,
} from "./auth.schema";
import {
  durableConversationTable,
  durableDocumentRevisionTable,
  durableDocumentTable,
  durableEntryTable,
  durableRecordIdTable,
  durableSessionTable,
  durableSubmissionTable,
  durableTaskTable,
} from "./durable.schema";
import {
  externalIdentityTable,
  gmailDeliveredTable,
  gmailWatchTable,
  integrationConfigChangeTable,
  integrationCommandGrantTable,
  integrationReachChangeTable,
  integrationObjectTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "./integration.schema";
import { memoryEntryTable } from "./memory.schema";
import { agentAttentionTable, deskMessageTable } from "./message.schema";
import {
  metricSeriesTable,
  metricBucketTable,
  metricSourceTable,
  metricImportCursorTable,
} from "./metrics.schema";
import {
  modelConnectionTable,
  modelCatalogTable,
  modelConnectionActivityTable,
  modelCredentialTable,
  modelQuotaTable,
  modelPoolTable,
  modelPoolPickTable,
} from "./models.schema";
import { scopeTable } from "./scope.schema";
import { scopeEventTable } from "./scopeEvent.schema";
import {
  secretAgentTable,
  secretReachChangeTable,
  secretTable,
  secretTriggerTable,
} from "./secret.schema";
import { skillTable } from "./skill.schema";
import {
  triggerRunTable,
  triggerTable,
  triggerTargetTable,
} from "./trigger.schema";
import { webhookRequestTable, webhookTable } from "./webhook.schema";

export const schema = {
  metricSeries: metricSeriesTable,
  metricBucket: metricBucketTable,
  metricSource: metricSourceTable,
  metricImportCursor: metricImportCursorTable,
  user: userTable,
  account: accountTable,
  verification: verificationTable,
  session: sessionTable,
  rateLimit: rateLimitTable,
  modelConnection: modelConnectionTable,
  modelCatalog: modelCatalogTable,
  modelConnectionActivity: modelConnectionActivityTable,
  modelCredential: modelCredentialTable,
  modelPool: modelPoolTable,
  modelPoolPick: modelPoolPickTable,
  modelQuota: modelQuotaTable,
  durableSession: durableSessionTable,
  durableRecordId: durableRecordIdTable,
  durableConversation: durableConversationTable,
  durableEntry: durableEntryTable,
  durableTask: durableTaskTable,
  durableSubmission: durableSubmissionTable,
  durableDocument: durableDocumentTable,
  durableDocumentRevision: durableDocumentRevisionTable,
  scope: scopeTable,
  scopeEvent: scopeEventTable,
  agent: agentTable,
  deskMessage: deskMessageTable,
  agentAttention: agentAttentionTable,
  attachment: attachmentTable,
  deskMessageAttachment: deskMessageAttachmentTable,
  memoryEntry: memoryEntryTable,
  secret: secretTable,
  secretAgent: secretAgentTable,
  secretReachChange: secretReachChangeTable,
  secretTrigger: secretTriggerTable,
  trigger: triggerTable,
  triggerTarget: triggerTargetTable,
  triggerRun: triggerRunTable,
  skill: skillTable,
  integration: integrationTable,
  integrationCommandGrant: integrationCommandGrantTable,
  integrationReachChange: integrationReachChangeTable,
  integrationConfigChange: integrationConfigChangeTable,
  integrationObject: integrationObjectTable,
  externalIdentity: externalIdentityTable,
  oauthApp: oauthAppTable,
  oauthAccount: oauthAccountTable,
  oauthLinkState: oauthLinkStateTable,
  gmailWatch: gmailWatchTable,
  gmailDelivered: gmailDeliveredTable,
  webhook: webhookTable,
  webhookRequest: webhookRequestTable,
};

export const relations = defineRelations(schema, () => ({}));
