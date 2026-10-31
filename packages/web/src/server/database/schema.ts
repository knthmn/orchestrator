import { defineRelations } from "drizzle-orm";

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
  modelConnectionTable,
  modelCredentialTable,
  modelTierTable,
} from "./models.schema";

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
};

export const relations = defineRelations(schema, () => ({}));
