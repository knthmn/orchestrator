import { defineRelations } from "drizzle-orm";

import {
  accountTable,
  rateLimitTable,
  sessionTable,
  userTable,
  verificationTable,
} from "./auth.schema";
import { modelConnectionTable, modelCredentialTable } from "./models.schema";

export const schema = {
  user: userTable,
  account: accountTable,
  verification: verificationTable,
  session: sessionTable,
  rateLimit: rateLimitTable,
  modelConnection: modelConnectionTable,
  modelCredential: modelCredentialTable,
};

export const relations = defineRelations(schema, () => ({}));
