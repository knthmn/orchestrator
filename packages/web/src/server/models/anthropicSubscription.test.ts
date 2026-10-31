import { describe, expect, it } from "vite-plus/test";

import { anthropicSubscriptionProvider } from "@/server/models/anthropicSubscription";

describe("anthropicSubscriptionProvider", () => {
  it("has only the subscription sign-in", () => {
    expect(anthropicSubscriptionProvider().auth.apiKey).toBeUndefined();
    expect(anthropicSubscriptionProvider().auth.oauth).toBeDefined();
  });
});
