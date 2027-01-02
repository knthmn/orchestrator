import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { finishShutdown, shutDownServices } from "./shutdown";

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

describe("shutDownServices", () => {
  it("lets running tools end before it closes their sessions and saves the machines", async () => {
    const steps: string[] = [];
    const step = (name: string) => () => {
      steps.push(name);
      return Promise.resolve();
    };
    const tools = Promise.withResolvers<undefined>();
    const waitForIdle = vi.fn(() => tools.promise);
    const done = shutDownServices({
      logger: pino({ level: "silent" }),
      attachments: { stop: vi.fn() },
      modelQuota: { stop: step("quota") },
      metricsSampler: { stop: step("sampler") },
      triggerScheduler: { stop: step("triggers") },
      agentSessions: { close: step("sessions") },
      metrics: { stop: step("metrics") },
      skills: { flush: step("skills") },
      runner: {
        stopAdmission: step("admission"),
        waitForIdle,
        close: step("machines"),
      },
    } as unknown as Parameters<typeof shutDownServices>[0]);
    await vi.waitFor(() => {
      expect(waitForIdle).toHaveBeenCalledWith(10_000);
    });
    expect(steps[0]).toBe("admission");
    expect(steps).not.toContain("sessions");
    expect(steps).not.toContain("machines");
    tools.resolve(undefined);
    await done;
    expect(steps.indexOf("sessions")).toBeLessThan(steps.indexOf("metrics"));
    expect(steps.indexOf("machines")).toBeLessThan(steps.indexOf("skills"));
  });
});
