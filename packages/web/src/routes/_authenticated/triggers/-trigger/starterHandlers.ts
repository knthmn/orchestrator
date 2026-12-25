export const STARTER_HANDLER = `async function handle(event, trigger) {
  // event: { type: "schedule", time, scheduledFor }
  // trigger: { name, targets, state, secrets }
  return {
    messages: [{ text: "It is " + event.scheduledFor }],
    state: trigger.state,
  };
}
`;

export const UNSIGNED_WEBHOOK_STARTER_HANDLER = `async function handle(event, trigger) {
  // event: { type: "webhook", time, request }
  // request: { id, method, query, headers, body, text(), json() }
  // trigger: { name, targets, state, secrets }
  return { messages: [{ text: event.request.text().slice(0, 20000) }] };
}
`;

export const SIGNED_WEBHOOK_STARTER_HANDLER = `async function handle(event, trigger) {
  const request = event.request;
  // Change the header name and format to what the service sends.
  const signature = request.headers.get("x-signature") ?? "";
  if (!(await isValid(signature, request.body, trigger.signingSecret))) {
    return { messages: [], response: { status: 401 } };
  }
  return { messages: [{ text: request.text().slice(0, 20000) }] };
}

async function isValid(signature, body, key) {
  const usage = { name: "HMAC", hash: "SHA-256" };
  const bytes = new TextEncoder().encode(key);
  const imported = await crypto.subtle.importKey("raw", bytes, usage, false, ["verify"]);
  const hex = signature.replace("sha256=", "").match(/../g) ?? [];
  const given = new Uint8Array(hex.map((pair) => parseInt(pair, 16)));
  return crypto.subtle.verify("HMAC", imported, given, body);
}
`;
