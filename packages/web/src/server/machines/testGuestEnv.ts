import { join, posix, relative, sep } from "node:path";

import type { Context } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

export function testGuestEnv(
  root: string,
  mounts: Readonly<Record<string, string>> = {},
): ExecutionEnv {
  const host = new NodeExecutionEnv({ cwd: root });
  const folders: [string, string][] = [
    ...Object.entries(mounts).sort(([a], [b]) => b.length - a.length),
    ["/", root],
  ];
  const toHost = (path: string) => {
    const guest = posix.resolve("/", path);
    const [prefix, hostPath] = folders.find(
      ([folder]) =>
        folder === "/" || guest === folder || guest.startsWith(`${folder}/`),
    ) ?? ["/", root];
    return join(hostPath, posix.relative(prefix, guest));
  };
  const toGuest = (path: string) => {
    for (const [prefix, hostPath] of folders) {
      const inside = relative(hostPath, path);
      if (inside === "" || !inside.startsWith("..")) {
        return posix.join(prefix, inside.split(sep).join("/"));
      }
    }
    return path;
  };
  const guest: Partial<ExecutionEnv> = {
    id: `test-guest:${root}`,
    cwd: "/work",
    async canonicalPath(path: string, context: Context) {
      const real = await host.canonicalPath(toHost(path), context);
      return real.ok ? { ok: true, value: toGuest(real.value) } : real;
    },
    openBinaryReader(
      path: string,
      options: { noFollow?: boolean } | undefined,
      context: Context,
    ) {
      return host.openBinaryReader(toHost(path), options, context);
    },
  };
  return guest as ExecutionEnv;
}
