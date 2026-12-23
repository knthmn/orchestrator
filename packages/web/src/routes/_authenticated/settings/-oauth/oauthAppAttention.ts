import type { OAuthAppDto } from "@/definitions/oauth.defn";

export type OAuthAppAttention = "credentials-rejected" | "pushes-rejected";

export function pushesRejected(push: OAuthAppDto["push"]): boolean {
  return (
    push !== null &&
    push.rejectedAt !== null &&
    (push.lastPushAt === null || push.rejectedAt > push.lastPushAt)
  );
}

export function oauthAppAttention(app: OAuthAppDto): OAuthAppAttention[] {
  return [
    ...(app.credentialsRejectedAt === null
      ? []
      : (["credentials-rejected"] as const)),
    ...(pushesRejected(app.push) ? (["pushes-rejected"] as const) : []),
  ];
}
