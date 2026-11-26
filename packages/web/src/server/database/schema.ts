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
  integrationObjectTable,
  integrationTable,
} from "./integration.schema";
import { memoryEntryTable } from "./memory.schema";
import {
  agentReadTable,
  deskMessageTable,
  peopleMessageTable,
  peopleQuestionTable,
} from "./message.schema";
import {
  modelConnectionTable,
  modelCredentialTable,
  modelTierTable,
} from "./models.schema";
import { scopeTable } from "./scope.schema";
import {
  secretAgentTable,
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
  user: userTable,
  account: accountTable,
  verification: verificationTable,
  session: sessionTable,
  rateLimit: rateLimitTable,
  modelConnection: modelConnectionTable,
  modelCredential: modelCredentialTable,
  modelTier: modelTierTable,
  durableSession: durableSessionTable,
  durableRecordId: durableRecordIdTable,
  durableConversation: durableConversationTable,
  durableEntry: durableEntryTable,
  durableTask: durableTaskTable,
  durableSubmission: durableSubmissionTable,
  durableDocument: durableDocumentTable,
  durableDocumentRevision: durableDocumentRevisionTable,
  scope: scopeTable,
  agent: agentTable,
  deskMessage: deskMessageTable,
  peopleMessage: peopleMessageTable,
  peopleQuestion: peopleQuestionTable,
  agentRead: agentReadTable,
  attachment: attachmentTable,
  deskMessageAttachment: deskMessageAttachmentTable,
  memoryEntry: memoryEntryTable,
  secret: secretTable,
  secretAgent: secretAgentTable,
  secretTrigger: secretTriggerTable,
  trigger: triggerTable,
  triggerTarget: triggerTargetTable,
  triggerRun: triggerRunTable,
  skill: skillTable,
  integration: integrationTable,
  integrationObject: integrationObjectTable,
  externalIdentity: externalIdentityTable,
  webhook: webhookTable,
  webhookRequest: webhookRequestTable,
};

export const relations = defineRelations(schema, () => ({}));
