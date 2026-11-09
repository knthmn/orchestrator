import { Type } from "@earendil-works/pi-ai";

import type { IntegrationKind } from "@/server/integrations/kinds";

export const fakeKind: IntegrationKind = {
  kind: "fake",
  name: "Fake",
  credential: { description: "Token of the fake service" },
  signingSecret: { description: "Signing secret of the fake service" },
  allowedHosts: ["fake.example"],
  objectRef: { pattern: /^[a-z]+-[0-9]+$/, example: "post-1" },
  handlers: [
    {
      name: "events",
      type: "webhook",
      purpose: "Events from the fake service",
      source: `
        async function handle(event, integration) {
          const body = event.request.json();
          if (body.secret !== integration.credential) {
            return { events: [], response: { status: 401, body: "no" } };
          }
          return {
            events: body.events,
            ...(body.signingSecret === undefined ? {} : { signingSecret: body.signingSecret }),
            state: {
              seen: (integration.state?.seen ?? 0) + body.events.length,
              signingSecret: integration.signingSecret ?? null,
            },
            response: { status: 200, body: "ok" },
          };
        }`,
    },
  ],
  tools: [
    {
      name: "post",
      description: "Post a comment on a fake object.",
      parameters: Type.Object({
        object: Type.String(),
        body: Type.String(),
      }),
      source: `
        async function call(args, ctx) {
          const signature = ctx.sender.actingFor ? "\\n\\n(via assistant)" : "";
          const prefix = ctx.sender.actingFor ? "" : "[" + ctx.sender.slug + "] ";
          const response = await fetch("https://fake.example/posts", {
            method: "POST",
            headers: { authorization: "Bearer " + ctx.credential, "content-type": "application/json" },
            body: JSON.stringify({ object: args.object, body: prefix + args.body + signature }),
          });
          const post = await response.json();
          ctx.own(post.id);
          return post;
        }`,
    },
  ],
};
