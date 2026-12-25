---
title: Webhooks
description: "Triggers with a public address that outside services call: limits, handler event, responses and signing secrets."
order: 9
---

# Webhooks

A webhook is a [trigger](triggers.md) that outside services call over HTTP.

Create one with **New webhook** under **Custom webhooks** in Settings > Integrations. Its page is at `/settings/integrations/webhooks/<id>` and shows the address, signing key, handler and history. Each history entry is a request with the run it caused. **Test** can use the latest request, an empty JSON request, or any request from the history.

## Address

- The address is `ORIGIN/api/webhooks/<token>`, with a random 32-byte token.
- It works without a session, for `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`.
- Unknown and deleted addresses return 404. A paused webhook, or a person webhook whose [signing secret is missing](#signing-secret), returns 503.
- If an authenticating proxy protects the app, bypass it on `/api/webhooks/`.
- Exposing the app on a public address, for example through a tunnel, is part of the deployment.

## Limits

- **Body:** 1 MB by default, set per webhook, from 1 KB to 10 MB. Larger requests get 413.
- **Rate:** 60 accepted requests per rolling hour by default, set per webhook in the same way, up to 3,600. Further requests get 429.
- Rejected requests are not stored and wake nobody.
- At most 100 webhooks exist at a time.

## Requests and handlers

- A webhook must have a handler.
- The server stores each request without its `Cookie` header, runs the handler and waits up to 30 seconds for it.
- The handler event is `{ type: "webhook", time, request }`. `time` is when the server received the request, also when it is delivered after a restart. `request` has `id`, `method`, `query` (`URLSearchParams`), `headers` (`Headers`), `body` (`Uint8Array`), `text()` and `json()`.
- The handler can return `response: { status, headers, body }` to answer the sender, for example a verification challenge. Otherwise the sender gets `200 ok`.
- A handler cannot set cookies, redirects or security headers. Every response is sandboxed.
- Messages from a webhook reach agents in a block marked as untrusted data from an outside sender, with the webhook's purpose and the request ID.
- The first failure notice of a failing handler carries the request in the same block.
- After a restart, the scheduler delivers requests that have no finished run.
- **Notion verification:** the server omits the verification body from new stored requests and failure notices. If processing stops before the signing secret is recorded, ask Notion to resend verification; the stored request cannot recover the token. Other webhook requests retain their normal history and recovery behavior.
- Requests are kept without a limit. A deleted webhook's requests and runs stay.

## Proposals

Agents cannot create or change custom webhooks. They propose, and a person decides on the webhook's page. Settings > Integrations lists what waits under **Webhooks to review**, including webhooks that are not reviewed yet.

- **New webhook:** the page is the create form, filled in by the agent. Edit anything, then choose **Activate**, **Create paused** or **Reject**. The webhook has no address until then.
- **Change:** the page shows old and new values, a line-by-line comparison of the handler, and which existing secrets the new code receives. The current version keeps running until you choose **Approve**.
- **Secrets:** an agent proposes only names and descriptions. You enter each value, or use the shared secret of the same name. Proposals never contain values.
- **Hidden characters:** a proposed handler cannot contain control characters, invisible characters or line breaks other than normal ones, because a reviewer could not see them. Some emoji contain such characters; write them as escapes.
- **Outdated change:** if the settings, secrets or signing choice of the webhook changed after the proposal, it cannot be approved and the agent must propose again. Replacing only a value does not count.
- **Replaced proposal:** when the agent proposes again, the new version replaces the waiting one. A decision applies only to the version you opened.
- **Test:** a proposal's test gets an empty JSON request and no secrets, signing key or saved state. Its web requests are real. Create the webhook paused to test it fully.
- The agent gets a message with the decision and your note.
- A webhook has at most one waiting change, and an agent at most 20 waiting proposals.
- An approved webhook belongs to people. Agents cannot pause, resume or delete it, except [administrators](administration.md), who still cannot activate or approve.

**Not reviewed** marks a webhook that an agent created before proposals existed. It keeps running, but its agent can no longer edit it. **Review** opens its settings; choose **Keep** or **Remove** for each shared secret, because the agent may have lost access to it. **Take over** gives the webhook to people and keeps its address and history.

## Signing secret

- A person chooses the signing of a new webhook: a shared secret, a private key or none. The form can generate a private key, take the service's own key, or leave the key for later.
- A private key belongs to the webhook only, like other [private secrets](triggers.md#private-secrets). Changing to a shared secret or none deletes it.
- **Generated key:** the form generates it in the browser. Copy it from the page that opens after you save. It cannot be shown again after you leave that page.
- **Missing value:** when a person webhook has a signing choice but no value, for example after its shared secret was deleted, requests get 503. They are not stored, run no handler and wake nobody, so the sender must send them again. Requests stored before that wait until a value is set. Agent webhooks still run.
- The server only supplies the value. The handler must check the signature; a handler that ignores it accepts every request.
- A shared signing secret is a normal [secret](secrets.md) bound to the webhook, `webhook-NAME` by default. The binding is exempt from the [secret checks](triggers.md#definition) of each run, so revoking a grant never breaks signature checks. A person webhook's signing secret gets no new grant. If an agent declared the secret, choosing it here ends that agent's own access and control, so the agent's other triggers may stop receiving it. Other grants stay, such as one to the agent's scope, so their holders can sign requests; the form warns about them. In contrast, an agent webhook's is granted to that agent.
- The handler reads it as `trigger.signingSecret`. In a person webhook, the same shared secret cannot also be one of the handler's secrets. A webhook that already has both keeps working, and the form shows the overlap. Remove it before you change other secrets. If you change the signing key, the old one stays as a normal secret until you remove it. Approving a proposed change to the secrets, or one that drops the signing key, removes it.

## Agent tools

- `propose_webhook` proposes a new webhook or a change to one, replaces a waiting proposal, or withdraws it.
- `get_webhook` shows the settings and handler of a custom webhook that wakes the agent. It refuses when the code contains the value of a secret or signing key, so keep credentials in secrets.
- `list_webhook_requests` and `get_webhook_request` read stored requests of the agent's own webhooks and of person webhooks that target it.
- Agents cannot test a webhook, because a test uses its stored secrets. People can, on the trigger page.
