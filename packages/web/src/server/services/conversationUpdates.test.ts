import type { ConversationView, EntryRecord } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import { viewUpdate } from "@/server/services/AgentSessionService";

const entry = (id: number): EntryRecord => ({
  id: id as EntryRecord["id"],
  conversationId: 1 as EntryRecord["conversationId"],
  kind: "pi.user",
  model: [{ role: "user", content: String(id), timestamp: 0 }],
});

const view = (ids: number[], before?: number): ConversationView =>
  ({
    conversation: { id: 1 },
    entries: ids.map(entry),
    ...(before === undefined ? {} : { before }),
    docs: {},
  }) as unknown as ConversationView;

const ids = (entries: readonly EntryRecord[]) => entries.map(({ id }) => id);

describe("viewUpdate", () => {
  it("starts with the whole window and says whether earlier entries exist", () => {
    const update = viewUpdate(view([5, 6], 4), undefined);

    expect(update).toMatchObject({
      reset: true,
      replace: true,
      hasEarlier: true,
    });
    expect(ids(update.entries)).toEqual([5, 6]);
  });

  it("sends only the entries after the newest one sent", () => {
    const update = viewUpdate(view([5, 6, 7, 8], 4), 6 as never);

    expect(update).toMatchObject({ reset: false, replace: false });
    expect(ids(update.entries)).toEqual([7, 8]);
  });

  it("keeps appending when the window drops entries the client already has", () => {
    const update = viewUpdate(view([60, 61], 59), 60 as never);

    expect(update.replace).toBe(false);
    expect(ids(update.entries)).toEqual([61]);
  });

  it("replaces the entries when the window starts past the newest one sent", () => {
    const update = viewUpdate(view([70, 71], 69), 10 as never);

    expect(update).toMatchObject({
      reset: false,
      replace: true,
      hasEarlier: true,
    });
    expect(ids(update.entries)).toEqual([70, 71]);
  });
});
