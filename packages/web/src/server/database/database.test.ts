import { sql } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

describe("getDatabase", () => {
  const { getContainer, openDatabase } = useTestDependencies();

  it("keeps working when Postgres ends an idle connection", async () => {
    const database = openDatabase();
    try {
      const result = await database.execute<{ pid: number }>(
        sql`SELECT pg_backend_pid() AS pid`,
      );
      const pid = result.rows[0]?.pid;
      await getContainer().cradle.database.execute(
        sql`SELECT pg_terminate_backend(${pid})`,
      );
      await expect
        .poll(() => database.$client.idleCount, { timeout: 5000 })
        .toBe(0);

      const after = await database.execute<{ ok: number }>(sql`SELECT 1 AS ok`);

      expect(after.rows).toEqual([{ ok: 1 }]);
    } finally {
      await database.$client.end();
    }
  });
});
