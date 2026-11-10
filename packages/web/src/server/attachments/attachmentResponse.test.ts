import { call } from "@orpc/server";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import { attachmentsRouter } from "@/server/endpoints/attachments.router";
import { useTestDependencies } from "@/server/testUtils";

import { attachmentResponse, contentDisposition } from "./attachmentResponse";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

describe("attachments", () => {
  const { getContainer } = useTestDependencies();

  beforeAll(async () => {
    for (const id of ["user-1", "user-2"]) {
      await getContainer()
        .cradle.database.insert(userTable)
        .values({
          id,
          name: id,
          email: `${id}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
    }
  });

  const cradleAs = (userId: string | undefined) => {
    const container = getContainer();
    return new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    userId === undefined
                      ? null
                      : {
                          user: {
                            id: userId,
                            name: userId,
                            email: `${userId}@example.com`,
                          },
                          session: { id: "session-1" },
                        },
                  ),
              },
            }
          : container.resolve(name),
    });
  };

  const upload = (file: File, userId = "user-1") =>
    call(
      attachmentsRouter.upload,
      { file },
      { context: { headers: new Headers(), cradle: cradleAs(userId) } },
    );

  const get = (id: string, userId: string | undefined, method = "GET") =>
    attachmentResponse({
      request: new Request(`https://test.local/api/attachments/${id}`, {
        method,
      }),
      cradle: cradleAs(userId),
      id,
    });

  it("uploads a file and refuses anonymous callers", async () => {
    const uploaded = await upload(
      new File([PNG], "shot.png", { type: "image/png" }),
    );
    expect(uploaded).toMatchObject({ name: "shot.png", mimeType: "image/png" });
    await expect(
      call(
        attachmentsRouter.upload,
        { file: new File(["x"], "x") },
        { context: { headers: new Headers(), cradle: cradleAs(undefined) } },
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("shows a real image inline with safe headers", async () => {
    const { id } = await upload(
      new File([PNG], "shot.png", { type: "image/png" }),
    );
    const response = await get(id, "user-1");
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": String(PNG.byteLength),
      "content-disposition": `inline; filename="shot.png"; filename*=UTF-8''shot.png`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    const head = await get(id, "user-1", "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("downloads other files, also ones that claim to be images", async () => {
    for (const [name, type] of [
      ["page.html", "text/html"],
      ["logo.svg", "image/svg+xml"],
      ["fake.png", "image/png"],
    ] as const) {
      const { id } = await upload(new File(["<b>x</b>"], name, { type }));
      const response = await get(id, "user-1");
      expect(response.headers.get("content-type")).toBe(
        "application/octet-stream",
      );
      expect(response.headers.get("content-disposition")).toMatch(
        /^attachment;/,
      );
    }
  });

  it("hides unsent uploads of others and refuses anonymous readers", async () => {
    const { id } = await upload(new File(["x"], "x.txt"));
    expect((await get(id, undefined)).status).toBe(404);
    expect((await get(id, "user-2")).status).toBe(404);
    expect((await get("not-a-uuid", "user-1")).status).toBe(404);
    expect((await get(crypto.randomUUID(), "user-1")).status).toBe(404);
  });

  it("encodes file names in Content-Disposition", () => {
    expect(contentDisposition("attachment", 'résumé "v1".pdf')).toBe(
      `attachment; filename="r_sum_ _v1_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22v1%22.pdf`,
    );
  });
});
