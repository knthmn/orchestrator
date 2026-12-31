import { expect, it, vi } from "vite-plus/test";

import { oversizedBody } from "@/server/testOversizedBody";
import type { AppStartContext } from "@/start";

import { Route } from "./google.push.$token";

it("rejects an oversized Google push before delivery even if cancellation fails", async () => {
  const receive = vi.fn();
  const request = new Request("https://example.test/api/google/push/test", {
    method: "POST",
    body: oversizedBody(64 * 1024),
    duplex: "half",
  } as RequestInit);
  const handlers = Route.options.server?.handlers;
  if (!handlers || typeof handlers === "function" || !handlers.POST)
    throw new Error("Missing POST handler");
  const response = await handlers.POST({
    request,
    pathname: "/api/google/push/$token",
    next: vi.fn(),
    params: { token: "test" },
    context: {
      container: { cradle: { gmailInbound: { receive } } },
    } as unknown as AppStartContext,
  });
  expect(response).toMatchObject({ status: 413 });
  expect(receive).not.toHaveBeenCalled();
});
