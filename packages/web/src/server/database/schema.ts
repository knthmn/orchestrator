import { defineRelations } from "drizzle-orm";

import {
  accountTable,
  rateLimitTable,
  sessionTable,
  userTable,
  verificationTable,
} from "./auth.schema";

export const schema = {
  user: userTable,
  account: accountTable,
  verification: verificationTable,
  session: sessionTable,
  rateLimit: rateLimitTable,
};

export const relations = defineRelations(schema, () => ({}));
