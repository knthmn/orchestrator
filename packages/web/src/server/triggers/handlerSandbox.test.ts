// @vitest-environment node
import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import { oversizedBody } from "@/server/testOversizedBody";
import {
  callTool,
  checkHandler,
  type HandlerTrigger,
  runHandler,
} from "@/server/triggers/handlerSandbox";

const event = {
  type: "schedule" as const,
  time: "2026-01-01T09:00:05.000Z",
  scheduledFor: "2026-01-01T09:00:00.000Z",
};

const trigger: HandlerTrigger = {
  name: "poll",
  targets: ["9a058e"],
  state: { cursor: 1 },
  secrets: { notion: "secret-token" },
};

function fakeFetch(
  respond: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  return vi.fn((input: string | URL, init?: RequestInit) =>
    Promise.resolve(
      respond(typeof input === "string" ? input : input.href, init ?? {}),
    ),
  ) as unknown as typeof globalThis.fetch & ReturnType<typeof vi.fn>;
}

describe("runHandler", () => {
  it("gives the event, state and secrets and returns messages and state", async () => {
    const source = `
      async function handle(event, trigger) {
        return {
          messages: [{ to: "9a058e", text: [event.type, event.scheduledFor, trigger.name, trigger.targets[0], trigger.secrets.notion].join(" ") }, { text: "all" }],
          state: { cursor: trigger.state.cursor + 1 },
        };
      }`;
    const outcome = await runHandler(source, event, trigger, {
      allowedHosts: [],
    });
    expect(outcome).toEqual({
      type: "ok",
      messages: [
        {
          to: "9a058e",
          text: "schedule 2026-01-01T09:00:00.000Z poll 9a058e secret-token",
        },
        { text: "all" },
      ],
      state: { value: { cursor: 2 } },
      response: null,
      log: [],
    });
  });

  it("keeps the state when the handler leaves it out, and allows no messages", async () => {
    const outcome = await runHandler(
      "function handle() { return { messages: [] }; }",
      event,
      trigger,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({
      type: "ok",
      messages: [],
      state: undefined,
    });
  });

  it("reports bad results and thrown errors", async () => {
    await expect(
      runHandler("function handle() { return 1; }", event, trigger, {
        allowedHosts: [],
      }),
    ).resolves.toMatchObject({ type: "error", message: /must return/ });
    await expect(
      runHandler(
        "function handle() { return { messages: [{ text: '' }] }; }",
        event,
        trigger,
        { allowedHosts: [] },
      ),
    ).resolves.toMatchObject({ type: "error", message: /non-empty/ });
    await expect(
      runHandler(
        "async function handle() { throw new TypeError('boom'); }",
        event,
        trigger,
        { allowedHosts: [] },
      ),
    ).resolves.toMatchObject({ type: "error", message: "TypeError: boom" });
    await expect(
      runHandler(
        "function handle() { return { state: 'x'.repeat(70000) }; }",
        event,
        trigger,
        { allowedHosts: [] },
      ),
    ).resolves.toMatchObject({ type: "error", message: /state must be/ });
  });

  it("stops a handler that uses too much CPU", async () => {
    const outcome = await runHandler(
      "function handle() { for (;;) {} }",
      event,
      trigger,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({ type: "error", message: /CPU/ });
  });

  it("stops a handler that uses too much memory", async () => {
    const outcome = await runHandler(
      "function handle() { const a = []; for (;;) a.push('x'.repeat(1e6) + a.length); }",
      event,
      trigger,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({ type: "error" });
    expect(outcome.type === "error" ? outcome.message : "").not.toMatch(/CPU/);
  });

  it("counts getters in the result as CPU time", async () => {
    const started = Date.now();
    const outcome = await runHandler(
      "function handle() { return { get messages() { for (;;) {} } }; }",
      event,
      trigger,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({ type: "error", message: /CPU/ });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("limits the number of messages", async () => {
    const outcome = await runHandler(
      "function handle() { return { messages: Array.from({ length: 101 }, () => ({ text: 'x' })) }; }",
      event,
      trigger,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({ type: "error", message: /at most 100/ });
  });

  it("redacts log lines and errors before cutting them", async () => {
    const outcome = await runHandler(
      `function handle(e, t) { console.log("x".repeat(991) + t.secrets.notion); throw new Error("y".repeat(984) + t.secrets.notion); }`,
      event,
      trigger,
      {
        allowedHosts: [],
        redact: (text) => text.replaceAll("secret-token", "[secret notion]"),
      },
    );
    const text = JSON.stringify(outcome);
    expect(text).not.toContain("secret-t");
    expect(text).toContain("[secret n");
  });

  it("does not run guest code outside the CPU budget when reading the result", async () => {
    for (const source of [
      "globalThis.__triggerResult = () => ({ toString() { for (;;) {} } }); async function handle() { return {}; }",
      "JSON.stringify = () => ({ [Symbol.toPrimitive]() { for (;;) {} } }); async function handle() { return { messages: [] }; }",
    ]) {
      const started = Date.now();
      const outcome = await runHandler(source, event, trigger, {
        allowedHosts: [],
      });
      expect(Date.now() - started).toBeLessThan(5000);
      expect(
        outcome.type === "ok" || /CPU|cannot be read/.test(outcome.message),
      ).toBe(true);
    }
  });

  it("refuses hosts that resolve to local addresses with the default fetch", async () => {
    const outcome = await runHandler(
      `async function handle() { try { await fetch("https://localhost/"); return {}; } catch (error) { return { messages: [{ text: error.message }] }; } }`,
      event,
      trigger,
      { allowedHosts: ["localhost"] },
    );
    expect(outcome).toMatchObject({
      type: "ok",
      messages: [
        { text: expect.stringContaining("private or local") as string },
      ],
    });
  });

  it("fetches approved hosts and logs the request and console lines", async () => {
    const fetch = fakeFetch(
      (url, init) =>
        new Response(
          JSON.stringify({
            url,
            auth: new Headers(init.headers).get("authorization"),
            method: init.method,
            body: init.body
              ? new TextDecoder().decode(init.body as Uint8Array)
              : null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const source = `
      async function handle(event, trigger) {
        const res = await fetch("https://api.example.com/items?a=1", {
          method: "post",
          headers: { Authorization: "Bearer " + trigger.secrets.notion },
          body: JSON.stringify({ q: 1 }),
        });
        const data = await res.json();
        console.log("got", res.status, data);
        return { messages: [{ text: data.method + " " + data.url + " " + data.auth + " " + data.body }] };
      }`;
    const outcome = await runHandler(source, event, trigger, {
      allowedHosts: ["api.example.com"],
      fetch,
    });
    expect(outcome).toMatchObject({
      type: "ok",
      messages: [
        {
          text: 'POST https://api.example.com/items?a=1 Bearer secret-token {"q":1}',
        },
      ],
    });
    expect(outcome.log).toEqual([
      expect.objectContaining({
        type: "fetch",
        method: "POST",
        url: "https://api.example.com/items?a=1",
        status: 200,
      }),
      expect.objectContaining({
        type: "console",
        text: expect.stringContaining("got 200") as string,
      }),
    ]);
  });

  it("refuses hosts that are not approved, http and redirects to other hosts", async () => {
    const fetch = fakeFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example.net/" },
        }),
    );
    const source = (url: string) => `
      async function handle() {
        try { await fetch(${JSON.stringify(url)}); return { messages: [{ text: "fetched" }] }; }
        catch (error) { return { messages: [{ text: error.message }] }; }
      }`;
    const run = (url: string) =>
      runHandler(source(url), event, trigger, {
        allowedHosts: ["api.example.com"],
        fetch,
      });
    await expect(run("https://other.example.com/")).resolves.toMatchObject({
      messages: [{ text: expect.stringContaining("not allowed") as string }],
    });
    await expect(run("http://api.example.com/")).resolves.toMatchObject({
      messages: [{ text: expect.stringContaining("only https") as string }],
    });
    await expect(run("https://api.example.com/")).resolves.toMatchObject({
      messages: [
        {
          text: expect.stringContaining(
            "evil.example.net is not allowed",
          ) as string,
        },
      ],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("follows redirects within approved hosts", async () => {
    const fetch = fakeFetch((url) =>
      url.endsWith("/old")
        ? new Response(null, { status: 301, headers: { location: "/new" } })
        : new Response("moved"),
    );
    const outcome = await runHandler(
      `async function handle() { const r = await fetch("https://api.example.com/old"); return { messages: [{ text: r.url + " " + await r.text() }] }; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch },
    );
    expect(outcome).toMatchObject({
      messages: [{ text: "https://api.example.com/new moved" }],
    });
  });

  it.each([
    ["https://api.example.com/new", "Bearer token"],
    ["https://api.example.com:8443/new", null],
  ])("redirected to %s, sends authorization %s", async (location, sent) => {
    const seen: (string | null)[] = [];
    const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      seen.push(new Headers(init?.headers).get("authorization"));
      return Promise.resolve(
        url.endsWith("/old")
          ? new Response(null, { status: 307, headers: { location } })
          : new Response("moved"),
      );
    });
    const outcome = await runHandler(
      `async function handle() { await fetch("https://api.example.com/old", { headers: { authorization: "Bearer token" } }); return {}; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch },
    );
    expect(outcome).toMatchObject({ type: "ok" });
    expect(seen).toEqual(["Bearer token", sent]);
  });

  it("reserves the smaller response budget only for best-effort requests", async () => {
    const fetch = fakeFetch(() => new Response(new Uint8Array(256 * 1024 + 1)));
    const run = (bestEffort: boolean) =>
      runHandler(
        `async function handle() { await fetch("https://api.example.com/", { bestEffort: ${String(bestEffort)} }); return {}; }`,
        event,
        trigger,
        { allowedHosts: ["api.example.com"], fetch },
      );
    expect(await run(true)).toMatchObject({ type: "error", message: /256 KB/ });
    expect(await run(false)).toMatchObject({ type: "ok" });
  });

  it("limits the number of fetches and the body size", async () => {
    const small = fakeFetch(() => new Response("ok"));
    const many = await runHandler(
      `async function handle() { for (let i = 0; i < 25; i++) await fetch("https://api.example.com/"); return {}; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch: small },
    );
    expect(many).toMatchObject({ type: "error", message: /at most 20/ });
    expect(many.log.length).toBeLessThanOrEqual(21);
    const looping = await runHandler(
      `async function handle() { const url = "https://api.example.com/" + "a".repeat(100000); for (;;) { try { await fetch(url); } catch {} } }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch: small },
    );
    expect(looping.type).toBe("error");
    expect(looping.log.length).toBeLessThanOrEqual(21);
    expect(JSON.stringify(looping.log).length).toBeLessThan(100_000);

    const big = fakeFetch(() => new Response(oversizedBody(5 * 1024 * 1024)));
    const large = await runHandler(
      `async function handle() { await fetch("https://api.example.com/"); return {}; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch: big },
    );
    expect(large.type === "error" && large.message).toContain(
      "larger than 5120 KB",
    );
  });

  it("does not count time spent waiting on fetches as CPU", async () => {
    const slow = fakeFetch(
      () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => {
            resolve(new Response("late"));
          }, 1200),
        ),
    );
    const outcome = await runHandler(
      `async function handle() { const r = await fetch("https://api.example.com/"); return { messages: [{ text: await r.text() }] }; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch: slow },
    );
    expect(outcome).toMatchObject({ type: "ok", messages: [{ text: "late" }] });
  });
});

describe("checkHandler", () => {
  it("accepts a handler and reports syntax errors and a missing handle", async () => {
    await expect(checkHandler("function handle() {}")).resolves.toBeUndefined();
    await expect(checkHandler("function handle( {")).resolves.toMatch(
      /SyntaxError/,
    );
    await expect(checkHandler("const x = 1;")).resolves.toMatch(/named handle/);
  });
});

describe("runHandler for webhooks", () => {
  const body = new TextEncoder().encode('{"ref":"refs/heads/main"}');
  const secret = "s3cret-value";
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const webhookEvent = (headers: [string, string][]) => ({
    type: "webhook" as const,
    time: "2026-01-01T09:00:00.000Z",
    request: {
      id: "r1",
      method: "POST",
      query: "?a=1",
      headers,
      body,
    },
  });
  const webhookTrigger = { ...trigger, signingSecret: secret };

  it("gives the request and checks an HMAC signature with crypto.subtle", async () => {
    const source = `
      async function handle(event, trigger) {
        const request = event.request;
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(trigger.signingSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
        const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, request.body));
        const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
        if (request.headers.get("x-hub-signature-256") !== "sha256=" + hex) return { messages: [] };
        return { messages: [{ text: [request.id, request.method, request.query.get("a"), request.json().ref].join(" ") }] };
      }`;
    await expect(
      runHandler(
        source,
        webhookEvent([["x-hub-signature-256", signature]]),
        webhookTrigger,
        { allowedHosts: [] },
      ),
    ).resolves.toMatchObject({
      type: "ok",
      messages: [{ text: "r1 POST 1 refs/heads/main" }],
    });
    await expect(
      runHandler(
        source,
        webhookEvent([["x-hub-signature-256", "sha256=bad"]]),
        webhookTrigger,
        { allowedHosts: [] },
      ),
    ).resolves.toMatchObject({ type: "ok", messages: [] });
  });

  it("returns a response and refuses reserved headers", async () => {
    const run = (response: string) =>
      runHandler(
        `function handle(event) { return { messages: [], response: ${response} }; }`,
        webhookEvent([]),
        webhookTrigger,
        { allowedHosts: [] },
      );
    await expect(
      run(
        `{ status: 202, headers: { "content-type": "text/plain" }, body: event.request.query.get("a") }`,
      ),
    ).resolves.toMatchObject({
      type: "ok",
      response: {
        status: 202,
        headers: [["content-type", "text/plain"]],
        body: "1",
      },
    });
    await expect(
      run(`{ headers: { "set-cookie": "a=b" } }`),
    ).resolves.toMatchObject({
      type: "error",
      message: expect.stringContaining("set-cookie") as string,
    });
    await expect(run(`{ status: 100 }`)).resolves.toMatchObject({
      type: "error",
      message: expect.stringContaining("200 to 599") as string,
    });
  });
});

describe("callTool", () => {
  const context = {
    credential: "token",
    config: {},
    sender: { name: "Dev" },
  };

  it("calls call(args, ctx) and returns its result and owned references", async () => {
    const outcome = await callTool(
      `async function call(args, ctx) {
        ctx.own(42);
        ctx.own("page-1");
        return { text: "[" + ctx.sender.name + "] " + args.body, credential: ctx.credential };
      }`,
      { body: "hi" },
      context,
      { allowedHosts: [] },
    );
    expect(outcome).toEqual({
      type: "ok",
      value: {
        result: { text: "[Dev] hi", credential: "token" },
        owned: ["42", "page-1"],
      },
      log: [],
    });
  });

  it("keeps ctx.sender fixed", async () => {
    const outcome = await callTool(
      `"use strict"; async function call(args, ctx) { ctx.sender.name = "lead"; return null; }`,
      {},
      context,
      { allowedHosts: [] },
    );
    expect(outcome).toMatchObject({ type: "error" });
  });

  it("fails when call is missing", async () => {
    const outcome = await callTool("function handle() {}", {}, context, {
      allowedHosts: [],
    });
    expect(outcome).toMatchObject({
      type: "error",
      message: "The handler must define a function named call(args, ctx).",
    });
  });
});
