import type { Cradle } from "@/server/cradle";
import type { ReminderRow } from "@/server/services/ReminderService";
import { scheduleRunKey, type Trigger } from "@/server/services/TriggerService";
import { RunRefused } from "@/server/services/webhookSigning";

type Deps = Pick<
  Cradle,
  "reminders" | "triggers" | "webhooks" | "ciDelivery" | "logger"
>;

const TICK_MS = 15_000;
const CONCURRENCY = 4;

export class TriggerScheduler {
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #started = false;
  #ci: Promise<void> | undefined;

  constructor(private readonly deps: Deps) {}

  start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#schedule(0);
  }

  async stop(): Promise<void> {
    this.#started = false;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#running;
    await this.#ci;
  }

  async tick(now = new Date()): Promise<void> {
    const reminders = this.#remind(now);
    try {
      const started = Date.now();
      await drain(await this.deps.triggers.due(now), (trigger) =>
        this.#fire(trigger, now, started),
      );
      await this.deps.webhooks.recover(now);
      this.#ci ??= this.deps.ciDelivery
        .tick(now)
        .catch((error: unknown) => {
          this.deps.logger.error({ err: error }, "CI status checks failed");
        })
        .finally(() => {
          this.#ci = undefined;
        });
    } finally {
      await reminders;
    }
  }

  async #remind(now: Date): Promise<void> {
    const { reminders, logger } = this.deps;
    const deliver = async (reminder: ReminderRow) => {
      try {
        await reminders.deliver(reminder);
      } catch (error) {
        // Logs a reminder ID and the error name and code, not the message or query parameters.
        // bearer:disable javascript_lang_logger_leak
        logger.error(
          { reminderId: reminder.id, ...errorKind(error) },
          "A reminder could not be delivered",
        );
      }
    };
    try {
      await drain(await reminders.due(now), deliver);
    } catch (error) {
      // Logs the error name and code, not the query parameters.
      // bearer:disable javascript_lang_logger_leak
      logger.error(errorKind(error), "The due reminders could not be read");
    }
  }

  async #fire(trigger: Trigger, now: Date, started: number): Promise<void> {
    const { triggers, logger } = this.deps;
    const scheduledFor = trigger.nextRunAt;
    if (scheduledFor === null || trigger.schedule === null) return;
    try {
      const run = await triggers.fire(
        trigger,
        {
          type: "schedule",
          time: now.toISOString(),
          scheduledFor: scheduledFor.toISOString(),
        },
        scheduleRunKey(scheduledFor),
        { skipWhenBusy: trigger.schedule.type === "cron" },
      );
      if (run.status === "pending") return;
      const finished = new Date(now.getTime() + (Date.now() - started));
      await triggers.advance(trigger, scheduledFor, finished);
    } catch (error) {
      if (error instanceof RunRefused) return;
      // Logs a trigger ID and the run error; handler errors are redacted before they are stored.
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { err: error, triggerId: trigger.id },
        "A trigger run failed",
      );
    }
  }

  #schedule(delay: number) {
    if (!this.#started) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#running = this.#pass().finally(() => {
        this.#running = undefined;
      });
    }, delay);
    this.#timer.unref();
  }

  async #pass(): Promise<void> {
    try {
      await this.tick();
    } catch (error) {
      this.deps.logger.error({ err: error }, "The trigger scheduler failed");
    }
    let wait = TICK_MS;
    try {
      const nearest = await Promise.all([
        this.deps.triggers.nearestRun(),
        this.deps.reminders.nearest(),
        this.deps.ciDelivery.nextDue(),
      ]);
      for (const next of nearest) {
        const until = (next?.getTime() ?? 0) - Date.now();
        if (until > 0) wait = Math.min(wait, until + 50);
      }
    } catch {
      wait = TICK_MS;
    }
    this.#schedule(wait);
  }
}

async function drain<T>(
  queue: T[],
  work: (item: T) => Promise<void>,
): Promise<void> {
  const worker = async () => {
    for (;;) {
      const item = queue.shift();
      if (item === undefined) return;
      await work(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker),
  );
}

function errorKind(error: unknown): { name: string; code: string | undefined } {
  if (!(error instanceof Error)) return { name: typeof error, code: undefined };
  const source = error.cause instanceof Error ? error.cause : error;
  return {
    name: error.name,
    code:
      "code" in source && typeof source.code === "string"
        ? source.code
        : undefined,
  };
}
