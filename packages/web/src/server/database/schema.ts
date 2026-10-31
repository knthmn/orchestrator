import { defineRelations } from "drizzle-orm";

import {
  accountTable,
  rateLimitTable,
  sessionTable,
  userTable,
  verificationTable,
} from "./auth.schema";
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
};

export const relations = defineRelations(schema, () => ({}));
