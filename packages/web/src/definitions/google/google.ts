import catalog from "./scopes.json";

export type GoogleScope = { scope: string; api: string; description: string };

export const GOOGLE_ISSUER = "https://accounts.google.com";
export const GOOGLE_IDENTITY_SCOPES = ["openid", "email"];
export const GOOGLE_RESOURCE_ORIGINS = [
  "https://gmail.googleapis.com",
  "https://www.googleapis.com",
];
export const GOOGLE_SCOPE_BASE = "https://www.googleapis.com/auth/";

const GOOGLE_SCOPE_ALIASES = new Map([
  [`${GOOGLE_SCOPE_BASE}userinfo.email`, "email"],
  [`${GOOGLE_SCOPE_BASE}userinfo.profile`, "profile"],
]);

export function grantedGoogleScopes(scopes: string[]): string[] {
  return [
    ...new Set(scopes.map((scope) => GOOGLE_SCOPE_ALIASES.get(scope) ?? scope)),
  ];
}

export const googleScopes: GoogleScope[] = catalog;
const byScope = new Map(googleScopes.map((entry) => [entry.scope, entry]));

export function googleScope(scope: string): GoogleScope {
  return (
    byScope.get(scope) ?? {
      scope,
      api: "Other",
      description: shortGoogleScope(scope),
    }
  );
}

export function shortGoogleScope(scope: string): string {
  return scope.startsWith(GOOGLE_SCOPE_BASE)
    ? scope.slice(GOOGLE_SCOPE_BASE.length)
    : scope;
}

export const GMAIL_READ_SCOPE = `${GOOGLE_SCOPE_BASE}gmail.readonly`;
export const GMAIL_SEND_SCOPE = `${GOOGLE_SCOPE_BASE}gmail.send`;
export const GMAIL_LABEL_SCOPE = `${GOOGLE_SCOPE_BASE}gmail.modify`;

export type GmailToolName =
  | "gmail_search"
  | "gmail_read"
  | "gmail_send"
  | "gmail_label";

export const GMAIL_TOOLS: {
  name: GmailToolName;
  scope: string;
  permission: string;
}[] = [
  { name: "gmail_search", scope: GMAIL_READ_SCOPE, permission: "read mail" },
  { name: "gmail_read", scope: GMAIL_READ_SCOPE, permission: "read mail" },
  { name: "gmail_send", scope: GMAIL_SEND_SCOPE, permission: "send mail" },
  {
    name: "gmail_label",
    scope: GMAIL_LABEL_SCOPE,
    permission: "change labels",
  },
];

export const GOOGLE_TOOL_SCOPES = [
  ...new Set(GMAIL_TOOLS.map((tool) => tool.scope)),
];
