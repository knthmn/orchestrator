import { describe, expect, it, vi } from "vite-plus/test";

import { readLimitedBody } from "./readLimitedBody";

describe("readLimitedBody", () => {
  it("copies exactly the supplied bytes up to the limit", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 0, 255, 2).subarray(1, 3));
        controller.enqueue(Uint8Array.of(128));
        controller.close();
      },
    });
    expect(await readLimitedBody(body, 3)).toEqual(Uint8Array.of(0, 255, 128));
  });

  it("stops and cancels on the first byte beyond the limit", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(0, 1));
        controller.enqueue(Uint8Array.of(2));
      },
      cancel,
    });
    expect(await readLimitedBody(body, 2)).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("returns empty bytes for both absent and empty bodies", async () => {
    const empty = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
    expect(await readLimitedBody(null, 0)).toEqual(new Uint8Array());
    expect(await readLimitedBody(empty, 0)).toEqual(new Uint8Array());
  });

  it("propagates read failures before overflow", async () => {
    const failure = new Error("Interrupted");
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(failure);
      },
    });
    await expect(readLimitedBody(body, 1)).rejects.toBe(failure);
  });
});
