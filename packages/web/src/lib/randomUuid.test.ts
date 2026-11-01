import { describe, expect, it } from "vite-plus/test";
import * as z from "zod";

import { randomUuid } from "./randomUuid";

describe("randomUuid", () => {
  it("makes distinct version 4 UUIDs", () => {
    const first = randomUuid();
    expect(z.uuid({ version: "v4" }).safeParse(first).success).toBe(true);
    expect(randomUuid()).not.toBe(first);
  });
});
