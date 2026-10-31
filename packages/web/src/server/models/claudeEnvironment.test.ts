import { describe, expect, it } from "vite-plus/test";

import { withoutEnvironmentSections } from "@/server/vendor/pi-claude-code/turn-relay";

// The environment text and both placements come from requests captured from
// Claude Code 2.1.309.
const ENVIRONMENT = [
  "# Environment",
  "You have been invoked in the following environment: ",
  " - Primary working directory: /srv/app",
  " - Is a git repository: true",
  " - Platform: linux",
  " - Shell: unknown",
  " - OS Version: Linux 6.8.0",
].join("\n");

type Payload = { system?: unknown; messages: unknown[] };

function rewrite(payload: Payload): Payload {
  const body = Buffer.from(JSON.stringify(payload));
  return JSON.parse(
    withoutEnvironmentSections(body).toString("utf8"),
  ) as Payload;
}

describe("withoutEnvironmentSections", () => {
  it("removes the section from a system message and keeps the date", () => {
    const result = rewrite({
      messages: [
        { role: "user", content: [{ type: "text", text: "Hi" }] },
        {
          role: "system",
          content: [
            {
              type: "text",
              text: `${ENVIRONMENT}\n\nToday's date is 2026-11-01.`,
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ],
    });

    expect(result.messages[1]).toEqual({
      role: "system",
      content: [
        {
          type: "text",
          text: "Today's date is 2026-11-01.",
          cache_control: { type: "ephemeral" },
        },
      ],
    });
  });

  it("removes a system reminder in the first user message", () => {
    const result = rewrite({
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `<system-reminder>\n${ENVIRONMENT}\n</system-reminder>`,
            },
            { type: "text", text: "Hi" },
          ],
        },
      ],
    });

    expect(result.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
    ]);
  });

  it("replaces a user message that held only the reminder", () => {
    const result = rewrite({
      messages: [
        {
          role: "user",
          content: `<system-reminder>\n${ENVIRONMENT}\n</system-reminder>`,
        },
        { role: "assistant", content: "OK" },
      ],
    });

    expect(result.messages[0]).toEqual({
      role: "user",
      content: "[Environment details removed]",
    });
    expect(JSON.stringify(result)).not.toContain("Primary working directory");
  });

  it("replaces a reminder-only block message and keeps its cache breakpoint", () => {
    const result = rewrite({
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `<system-reminder>\n${ENVIRONMENT}\n</system-reminder>`,
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ],
    });

    expect(result.messages).toEqual([
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "[Environment details removed]",
            cache_control: { type: "ephemeral" },
          },
        ],
      },
    ]);
  });

  it("keeps the rest of a reminder that also holds other text", () => {
    const result = rewrite({
      messages: [
        {
          role: "user",
          content: `<system-reminder>\n${ENVIRONMENT}\n\nToday's date is 2026-11-01.\n</system-reminder>\nHi`,
        },
      ],
    });

    expect(result.messages).toEqual([
      {
        role: "user",
        content:
          "<system-reminder>\nToday's date is 2026-11-01.\n</system-reminder>\nHi",
      },
    ]);
  });

  it("removes the section from the top-level system prompt", () => {
    const result = rewrite({
      system: [
        { type: "text", text: "You are an agent." },
        { type: "text", text: ENVIRONMENT },
      ],
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(result.system).toEqual([
      { type: "text", text: "You are an agent." },
    ]);
  });

  it("drops an update-only system message and keeps its cache breakpoint", () => {
    const result = rewrite({
      messages: [
        { role: "user", content: [{ type: "text", text: "Hi" }] },
        {
          role: "system",
          content: [
            {
              type: "text",
              text: "# Environment update\nThe primary working directory is no longer a git worktree.",
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ],
    });

    expect(result.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Hi", cache_control: { type: "ephemeral" } },
        ],
      },
    ]);
  });

  it("leaves a user's own Environment heading alone", () => {
    const body = Buffer.from(
      JSON.stringify({
        messages: [
          { role: "user", content: "Notes\n\n# Environment\nUse Node 22." },
        ],
      }),
    );

    expect(withoutEnvironmentSections(body)).toBe(body);
  });
});
