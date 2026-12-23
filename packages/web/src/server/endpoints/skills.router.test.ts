import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { call } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import { skillsRouter as router } from "@/server/endpoints/skills.router";
import { useTestDependencies } from "@/server/testUtils";

const person = { kind: "person" as const, id: "user-1", name: "Ann" };

describe("skills router", () => {
  const { getContainer } = useTestDependencies();
  let rootId = "";
  let projectId = "";

  const context = (signedIn = true) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    signedIn
                      ? {
                          user: { id: "user-1", name: "Ann", email: "a@x.y" },
                          session: { id: "session-1" },
                        }
                      : null,
                  ),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  beforeAll(async () => {
    const { cradle } = getContainer();
    await cradle.database.insert(userTable).values({
      id: "user-1",
      name: "Ann",
      email: "a@x.y",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    rootId = (await cradle.scopes.first()).id;
    projectId = (
      await cradle.scopes.create({ name: "Project" }, person)
    )._unsafeUnwrap().id;
    await cradle.skills.start();
  });

  afterAll(async () => {
    await getContainer().cradle.skills.flush();
  });

  const create = async (scopeId: string, name: string) => {
    const { skills } = getContainer().cradle;
    const dir = join(skills.scopeDir(scopeId), name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      `---\nname: ${name}\ndescription: Deploy the web app.\n---\n`,
    );
    await skills.saveFromDisk(scopeId, name, null);
  };

  it("lists, moves and deletes skills", async () => {
    await create(rootId, "deploy");
    const list = await call(router.list, undefined, context());
    expect(list.skills.map((skill) => skill.name)).toEqual(["deploy"]);
    expect(list.unsaved).toEqual([]);

    const moved = await call(
      router.move,
      { scope: "general", name: "deploy", scopeId: projectId },
      context(),
    );
    expect(moved.scope.slug).toBe("project");
    await expect(
      call(router.get, { scope: "general", name: "deploy" }, context()),
    ).rejects.toMatchObject({ code: "SKILL_NOT_FOUND" });

    await call(router.delete, { scope: "project", name: "deploy" }, context());
    await expect(
      call(router.get, { scope: "project", name: "deploy" }, context()),
    ).rejects.toMatchObject({ code: "SKILL_NOT_FOUND" });
  });

  it("refuses a move to a scope that has a skill with the same name", async () => {
    await create(rootId, "dup");
    await create(projectId, "dup");
    await expect(
      call(
        router.move,
        { scope: "project", name: "dup", scopeId: rootId },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SKILL_EXISTS" });
  });

  it("requires a signed-in user", async () => {
    await expect(
      call(router.list, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
