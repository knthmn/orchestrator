import type { Logger } from "pino";

import { EmailAdapter } from "@/server/services/EmailAdapter";

import type { Auth } from "./auth";
import type { Drizzle } from "./database/database";

export type Cradle = {
  logger: Logger;
  database: Drizzle;
  email: EmailAdapter;
  auth: Auth;
};
