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

export function canonicalExternalUserId(kind: string, id: string): string {
  return kind === OAUTH_KIND ? id.trim().toLowerCase() : id;
}

export const GOOGLE_TOOLS_KEY = "google";

export const GMAIL_KIND = "gmail";
export const GMAIL_REF =
  /^gmail:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/(?:thread|message)\/[A-Za-z0-9_-]{1,100})?$/;
export const GMAIL_CLAIM_REF =
  /^gmail:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/thread\/[A-Za-z0-9_-]{1,100})?$/;
export const GMAIL_REF_EXAMPLE =
  "gmail:<connection id>/thread/<thread id>, or gmail:<connection id> for the mailbox";
