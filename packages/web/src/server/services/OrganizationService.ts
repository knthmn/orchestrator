import { eq, sql } from "drizzle-orm";

import type { OrganizationDto, ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { organizationTable } from "@/server/database/organization.schema";

import { recordOrganizationEvent } from "./scopeEvents";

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
  ): Promise<OrganizationDto> {
    await this.get();
    return this.deps.database.transaction(async (tx) => {
      const [previous] = await tx
        .select()
        .from(organizationTable)
        .for("update");
      if (previous === undefined)
        throw new Error("The organization is missing");
      if (previous.instructions === instructions)
        return {
          instructions: previous.instructions,
          updatedAt: previous.updatedAt,
        };
      const [row] = await tx
        .update(organizationTable)
        .set({ instructions, updatedAt: sql`now()` })
        .where(eq(organizationTable.singleton, true))
        .returning();
      if (row === undefined) throw new Error("The organization is missing");
      await recordOrganizationEvent(tx, actor, {
        kind: "instructions",
        previous: previous.instructions,
        current: instructions,
      });
      return { instructions: row.instructions, updatedAt: row.updatedAt };
    });
  }
}
