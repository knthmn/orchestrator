import {
  cleanupSessionResources,
  registerSessionResourceCleanup,
} from "@earendil-works/pi-ai/session-resources";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { connectionSession } from "@/server/models/connectionSession";

afterEach(() => {
  cleanupSessionResources();
});

describe("connectionSession", () => {
  it("isolates connections, owners and credential generations with opaque IDs", () => {
    const a = connectionSession("owner", "connection-a", "mock-secret-a");
    expect(a).toMatch(/^[a-f0-9-]{36}$/);
    expect(connectionSession("owner", "connection-a", "mock-secret-a")).toBe(a);
    expect(
      connectionSession("owner", "connection-b", "mock-secret-a"),
    ).not.toBe(a);
    expect(
      connectionSession("other", "connection-a", "mock-secret-a"),
    ).not.toBe(a);
    const rotated = connectionSession("owner", "connection-a", "mock-secret-b");
    expect(rotated).not.toBe(a);
    expect(
      connectionSession("owner", "connection-a", "mock-secret-a"),
    ).not.toBe(a);
    expect(
      connectionSession(undefined, "connection-a", "mock-secret-a"),
    ).toBeUndefined();
    expect(
      connectionSession("owner", "connection-a", undefined),
    ).toBeUndefined();
  });

  it("cleans every exact alias for one owner, including older auth generations", () => {
    const a = connectionSession("owner", "a", "mock-a");
    const b = connectionSession("owner", "b", "mock-b");
    const rotated = connectionSession("owner", "a", "mock-rotated");
    const other = connectionSession("other", "a", "mock-a");
    const cleaned: (string | undefined)[] = [];
    const unsubscribe = registerSessionResourceCleanup((id) => {
      cleaned.push(id);
    });
    try {
      cleanupSessionResources("owner");
      expect(cleaned).toEqual(expect.arrayContaining(["owner", a, b, rotated]));
      expect(cleaned).not.toContain(other);
      expect(connectionSession("other", "a", "mock-a")).toBe(other);
      expect(connectionSession("owner", "a", "mock-a")).not.toBe(a);
    } finally {
      unsubscribe();
    }
  });

  it("finishes all alias cleanup if one cleanup callback throws", () => {
    const a = connectionSession("owner", "a", "mock-a");
    const b = connectionSession("owner", "b", "mock-b");
    const cleaned: (string | undefined)[] = [];
    const unsubscribe = registerSessionResourceCleanup((id) => {
      cleaned.push(id);
      if (id === a) throw new Error("Synthetic cleanup failure");
    });
    try {
      expect(() => {
        cleanupSessionResources("owner");
      }).toThrow(AggregateError);
      expect(cleaned).toContain(b);
      expect(connectionSession("owner", "a", "mock-a")).not.toBe(a);
    } finally {
      unsubscribe();
    }
  });
});
