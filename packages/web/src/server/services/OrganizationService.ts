import { eq, sql } from "drizzle-orm";

import type { OrganizationDto } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { organizationTable } from "@/server/database/organization.schema";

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

  async setInstructions(instructions: string): Promise<OrganizationDto> {
    const current = await this.get();
    if (current.instructions === instructions) return current;
    const [row] = await this.deps.database
      .update(organizationTable)
      .set({ instructions, updatedAt: sql`now()` })
      .where(eq(organizationTable.singleton, true))
      .returning();
    if (row === undefined) throw new Error("The organization is missing");
    return { instructions: row.instructions, updatedAt: row.updatedAt };
  }
}
