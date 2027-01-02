import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { describe, expect, it, vi } from "vite-plus/test";

import { MachineLostError } from "@/server/machines/machineErrors";
import { removeCommandHome } from "@/server/services/commandHome";

describe("removeCommandHome", () => {
  const remove = vi.fn(() => Promise.resolve({ ok: true }));
  const env = { remove } as unknown as ExecutionEnv;

  it("removes the folder, but starts no machine for it after the VM was lost", async () => {
    const lost = new Error("Lost", { cause: new MachineLostError("Lost") });
    await removeCommandHome(env, "/tmp/home", lost);
    expect(remove).not.toHaveBeenCalled();
    await removeCommandHome(env, "/tmp/home", new Error("Timed out"));
    await removeCommandHome(env, "/tmp/home", undefined);
    expect(remove).toHaveBeenCalledTimes(2);
  });
});
