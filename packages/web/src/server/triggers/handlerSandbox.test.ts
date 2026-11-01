// @vitest-environment node
import { describe, expect, it, vi } from "vite-plus/test";

import {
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
  targets: ["web-dev"],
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
          messages: [{ to: "web-dev", text: [event.type, event.scheduledFor, trigger.name, trigger.targets[0], trigger.secrets.notion].join(" ") }, { text: "all" }],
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
          to: "web-dev",
          text: "schedule 2026-01-01T09:00:00.000Z poll web-dev secret-token",
        },
        { text: "all" },
      ],
      state: { value: { cursor: 2 } },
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

    const big = fakeFetch(() => new Response("x".repeat(6 * 1024 * 1024)));
    const large = await runHandler(
      `async function handle() { await fetch("https://api.example.com/"); return {}; }`,
      event,
      trigger,
      { allowedHosts: ["api.example.com"], fetch: big },
    );
    expect(large).toMatchObject({ type: "error", message: /larger than/ });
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
