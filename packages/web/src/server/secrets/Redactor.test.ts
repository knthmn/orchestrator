import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { Redactor } from "@/server/secrets/Redactor";

function redactor(values: Record<string, string>) {
  const redactor = new Redactor();
  for (const [key, value] of Object.entries(values)) redactor.add(key, value);
  return redactor;
}

function streamed(target: Redactor, chunks: (string | Uint8Array)[]) {
  let out = "";
  const stream = target.stream((text) => {
    out += text;
  });
  for (const chunk of chunks) stream.push(chunk);
  stream.flush();
  return out;
}

describe("Redactor", () => {
  it("replaces every known value with its key", () => {
    const target = redactor({ github: "ghp_secret", notion: "ntn_token" });

    expect(target.redact("a ghp_secret b ntn_token ghp_secret")).toBe(
      "a [secret github] b [secret notion] [secret github]",
    );
  });

  it("prefers the longest match", () => {
    const target = redactor({ short: "abcd", long: "abcdefgh" });

    expect(target.redact("xabcdefghx abcd")).toBe(
      "x[secret long]x [secret short]",
    );
  });

  it("names both keys of overlapping values", () => {
    const target = redactor({ a: "1234abcd", b: "abcd5678" });

    expect(target.redact("1234abcd5678")).toBe("[secret a, b]");
  });

  it("catches a value split across chunks", () => {
    const target = redactor({ github: "ghp_secret" });

    expect(streamed(target, ["out: gh", "p_sec", "ret done"])).toBe(
      "out: [secret github] done",
    );
  });

  it("flushes held text at the end", () => {
    const target = redactor({ github: "ghp_secret" });

    expect(streamed(target, ["ends with ghp_sec"])).toBe("ends with ghp_sec");
  });

  it("decodes UTF-8 split across byte chunks", () => {
    const target = redactor({ key: "pässword" });
    const bytes = new TextEncoder().encode("x pässword y");

    expect(streamed(target, [bytes.slice(0, 4), bytes.slice(4)])).toBe(
      "x [secret key] y",
    );
  });

  it("keeps old values after a replacement", () => {
    const target = redactor({ github: "old-value" });
    target.add("github", "new-value");

    expect(target.redact("old-value new-value")).toBe(
      "[secret github] [secret github]",
    );
  });

  it("redacts results, details and diagnostics", () => {
    const target = redactor({ github: "ghp_secret" });

    expect(
      target.result({
        output: [{ type: "text", text: "ghp_secret" }],
        details: { nested: ["ghp_secret"] },
        diagnostics: [{ severity: "warn", message: "ghp_secret" }],
      }),
    ).toEqual({
      output: [{ type: "text", text: "[secret github]" }],
      details: { nested: ["[secret github]"] },
      diagnostics: [{ severity: "warn", message: "[secret github]" }],
    });
  });

  it("keeps the unredacted output file of bash from calling tools", async () => {
    const dir = await mkdtemp(join(tmpdir(), "redactor-"));
    vi.stubEnv("TMPDIR", dir);
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    });
    const target = redactor({ github: "ghp_secret" });
    const tool = target.tool(createBashTool({ maxLines: 5 }));
    const lines: string[] = [];
    const env = new NodeExecutionEnv({ cwd: process.cwd() });
    const api = {
      caller: "tools",
      env,
      outputWindow: { maxBytes: 50_000, maxLines: 5 },
      output: (chunk: string | Uint8Array) => {
        lines.push(
          typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
        );
      },
      retainedOutput: () => ({
        text: lines.join("").split("\n").slice(-5).join("\n"),
        truncated: true,
      }),
      diagnostic: () => {},
    } as unknown as ToolExecutionApi;

    const result = await tool.execute(
      { command: "for i in $(seq 50); do echo $i ghp_secret; done" },
      api,
      BACKGROUND_CONTEXT,
    );

    expect(result).toMatchObject({
      structuredOutput: {
        output:
          [47, 48, 49, 50].map((line) => `${line} [secret github]`).join("\n") +
          "\n",
        fullOutputPath: expect.stringContaining(dir) as string,
      },
    });
  });
});
