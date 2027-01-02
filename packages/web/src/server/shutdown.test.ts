import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { finishShutdown } from "./shutdown";

describe("finishShutdown", () => {
  const logger = pino({ level: "silent" });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("waits for the other tasks when one fails, then reports it", async () => {
    let finished = false;
    const slow = new Promise<void>((resolve) => {
      setTimeout(() => {
        finished = true;
        resolve();
      }, 20);
    });
    await expect(
      finishShutdown(logger, [Promise.reject(new Error("broken")), slow]),
    ).rejects.toThrow(AggregateError);
    expect(finished).toBe(true);
  });

  it("stops waiting after the limit", async () => {
    const error = vi.spyOn(logger, "error");
    await finishShutdown(logger, [new Promise(() => undefined)], 10);
    expect(error).toHaveBeenCalledWith("The shutdown did not finish in time");
  });
});
