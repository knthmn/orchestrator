import type { IntegrationKind } from "@/server/integrations/kinds";

export const OAUTH_KIND = "oauth";

export const oauthKind: IntegrationKind = {
  kind: OAUTH_KIND,
  name: "OAuth account",
  credential: { description: "" },
  allowedHosts: [],
  handlers: [],
  tools: [],
};

export const GOOGLE_TOOLS_KEY = "google";
