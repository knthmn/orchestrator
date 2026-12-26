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
import { ciSummaryTable, ciWatchTable } from "./ci.schema";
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
import { grantEventTable } from "./grant.schema";
import {
  externalIdentityTable,
  gmailDeliveredTable,
  gmailWatchTable,
  integrationConfigChangeTable,
  integrationGrantTable,
  integrationObjectTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "./integration.schema";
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
import { organizationTable } from "./organization.schema";
import { reminderTable } from "./reminder.schema";
import { scopeTable } from "./scope.schema";
import { scopeEventTable } from "./scopeEvent.schema";
import {
  secretGrantTable,
  secretTable,
  secretTriggerTable,
  triggerSecretTable,
} from "./secret.schema";
import { skillEnablementTable, skillTable } from "./skill.schema";
import {
  triggerRunTable,
  triggerTable,
  triggerTargetTable,
} from "./trigger.schema";
import { webhookRequestTable, webhookTable } from "./webhook.schema";
import { webhookProposalTable } from "./webhookProposal.schema";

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
  organization: organizationTable,
  scope: scopeTable,
  scopeEvent: scopeEventTable,
  agent: agentTable,
  deskMessage: deskMessageTable,
  agentAttention: agentAttentionTable,
  attachment: attachmentTable,
  deskMessageAttachment: deskMessageAttachmentTable,
  secret: secretTable,
  secretGrant: secretGrantTable,
  grantEvent: grantEventTable,
  secretTrigger: secretTriggerTable,
  triggerSecret: triggerSecretTable,
  trigger: triggerTable,
  triggerTarget: triggerTargetTable,
  triggerRun: triggerRunTable,
  reminder: reminderTable,
  skill: skillTable,
  skillEnablement: skillEnablementTable,
  integration: integrationTable,
  integrationGrant: integrationGrantTable,
  integrationConfigChange: integrationConfigChangeTable,
  integrationObject: integrationObjectTable,
  externalIdentity: externalIdentityTable,
  oauthApp: oauthAppTable,
  oauthAccount: oauthAccountTable,
  oauthLinkState: oauthLinkStateTable,
  gmailWatch: gmailWatchTable,
  gmailDelivered: gmailDeliveredTable,
  ciWatch: ciWatchTable,
  ciSummary: ciSummaryTable,
  webhook: webhookTable,
  webhookRequest: webhookRequestTable,
  webhookProposal: webhookProposalTable,
};

export const relations = defineRelations(schema, () => ({}));
