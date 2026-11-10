import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { installationId } from "@/server/models/installationId";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("installationId", () => {
  it("creates one id under concurrent first use and reuses it", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "install-id-")), "data");

    const ids = await Promise.all(
      Array.from({ length: 20 }, () => installationId(dir)),
    );

    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(UUID);
    expect(
      (await readFile(join(dir, "model-provider-device-id"), "utf8")).trim(),
    ).toBe(ids[0]);
    expect(await installationId(dir)).toBe(ids[0]);
  });

  it("refuses a file without a UUID instead of replacing it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "install-id-"));
    writeFileSync(join(dir, "model-provider-device-id"), "");

    await expect(installationId(dir)).rejects.toThrow("installation UUID");
  });
});
