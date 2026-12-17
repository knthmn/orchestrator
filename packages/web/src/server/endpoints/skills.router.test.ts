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

  it("creates, lists, saves and deletes skills", async () => {
    const created = await call(
      router.create,
      { scopeId: rootId, name: "deploy", description: "Deploy the web app." },
      context(),
    );
    expect(created).toMatchObject({
      name: "deploy",
      scope: {
        id: rootId,
        slug: "general",
        name: "General",
        color: "gray",
      },
      description: "Deploy the web app.",
      problems: [],
      updatedBy: { type: "user", id: "user-1", name: "Ann" },
    });

    const saved = await call(
      router.save,
      {
        scope: "general",
        name: "deploy",
        textFiles: {
          "SKILL.md": "---\nname: deploy\ndescription: Changed.\n---\n",
        },
      },
      context(),
    );
    expect(saved.description).toBe("Changed.");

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

  it("refuses a second skill with the same name in a scope", async () => {
    const dup = (scopeId: string, description: string) =>
      call(router.create, { scopeId, name: "dup", description }, context());
    await dup(rootId, "One.");
    await dup(projectId, "In the project.");
    await expect(dup(rootId, "Two.")).rejects.toMatchObject({
      code: "SKILL_EXISTS",
    });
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
