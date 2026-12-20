import { eq, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { OrganizationDto, ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { organizationTable } from "@/server/database/organization.schema";
import { hasAdministration } from "@/server/services/scopeAuthority";

type Deps = Pick<Cradle, "database">;

export class OrganizationService {
  constructor(private readonly deps: Deps) {}

  async get(): Promise<OrganizationDto> {
    await this.deps.database
      .insert(organizationTable)
      .values({ singleton: true })
      .onConflictDoNothing();
    const [row] = await this.deps.database.select().from(organizationTable);
    if (row === undefined) throw new Error("The organization is missing");
    return { instructions: row.instructions, updatedAt: row.updatedAt };
  }

  async setInstructions(
    instructions: string,
    actor: ScopeActor,
  ): Promise<Result<OrganizationDto, { type: "NOT_ADMINISTRATOR" }>> {
    await this.get();
    const row = await this.deps.database.transaction(async (tx) => {
      if (!(await hasAdministration(tx, actor))) return undefined;
      const [current] = await tx
        .select()
        .from(organizationTable)
        .where(eq(organizationTable.singleton, true))
        .for("no key update");
      if (current === undefined) throw new Error("The organization is missing");
      if (current.instructions === instructions) return current;
      const [updated] = await tx
        .update(organizationTable)
        .set({ instructions, updatedAt: sql`now()` })
        .where(eq(organizationTable.singleton, true))
        .returning();
      if (updated === undefined) throw new Error("The organization is missing");
      return updated;
    });
    return row === undefined
      ? err({ type: "NOT_ADMINISTRATOR" })
      : ok({ instructions: row.instructions, updatedAt: row.updatedAt });
  }
}
