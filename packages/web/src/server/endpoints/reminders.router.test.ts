import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { reminderTable } from "@/server/database/reminder.schema";
import { remindersRouter as router } from "@/server/endpoints/reminders.router";
import { useTestDependencies } from "@/server/testUtils";

describe("reminders router", () => {
  const { getContainer } = useTestDependencies();

  const context = () => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) => {
        if (name === "auth")
          return {
            api: {
              getSession: () =>
                Promise.resolve({
                  user: { id: "user-1", name: "Ann", email: "a@x.y" },
                  session: { id: "session-1" },
                }),
            },
          };
        if (name === "secrets")
          return {
            redactor: {
              redact: (text: string) => text.replaceAll("hunter2", "[secret]"),
            },
          };
        return container.resolve(name);
      },
    });
    return { context: { headers: new Headers(), cradle } };
  };

  it("lists redacted reminders and says why one cannot be cancelled", async () => {
    const { database, modelPools, scopes, reminders } = getContainer().cradle;
    const agentId = randomUUID();
    await database.insert(agentTable).values({
      id: agentId,
      address: agentId.slice(0, 8),
      name: agentId,
      role: "",
      instructions: "",
      deskSessionId: randomUUID(),
      poolId: await modelPools.defaultPoolId(),
      scopeId: (await scopes.first()).id,
    });
    const dueAt = new Date(Date.now() + 3_600_000);
    const { id } = await reminders.create({
      agentId,
      message: "Log in with hunter2",
      dueAt,
    });

    expect(await call(router.list, { agentId }, context())).toEqual({
      reminders: [{ id, message: "Log in with [secret]", dueAt }],
    });

    await database
      .update(reminderTable)
      .set({ deliveredAt: new Date() })
      .where(eq(reminderTable.id, id));
    await expect(
      call(router.cancel, { reminderId: id }, context()),
    ).rejects.toMatchObject({ code: "REMINDER_DELIVERED", status: 409 });
    await expect(
      call(router.cancel, { reminderId: randomUUID() }, context()),
    ).rejects.toMatchObject({ code: "REMINDER_NOT_FOUND", status: 404 });
  });
});
