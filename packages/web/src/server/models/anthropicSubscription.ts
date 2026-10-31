import type { OAuthAuth, Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";

export function anthropicSubscriptionProvider(): Provider<"anthropic-messages"> {
  const provider = anthropicProvider();
  const { apiKey: _apiKey, ...auth } = provider.auth;

  return { ...provider, auth };
}

export function anthropicOAuth(): OAuthAuth {
  const oauth = anthropicSubscriptionProvider().auth.oauth;
  if (oauth === undefined) throw new Error("Anthropic has no sign-in");
  return oauth;
}
