import { mkdir } from "node:fs/promises";
import { posix } from "node:path";

import type { VfsHookContext } from "@earendil-works/gondolin";

import { createOverlayProvider, errnoError } from "./overlayProvider.ts";
import type { ScopeSkillsView } from "./Runner.ts";

type Gondolin = typeof import("@earendil-works/gondolin");
type Provider = InstanceType<Gondolin["RealFSProvider"]>;

type Spec = {
  scopes: () => Promise<readonly ScopeSkillsView[]>;
  onWrite: (layerId: string, path: string) => void;
  rewriting?: (layerId: string, name: string) => boolean;
};

export function createScopeSkillsProvider(
  sdk: Gondolin,
  spec: Spec,
  writtenPaths: (context: VfsHookContext) => string[],
): Provider {
  const providers = new Map<string, Provider>();

  const providerFor = (view: ScopeSkillsView) => {
    const id = view.layers[0]?.id;
    if (id === undefined) throw errnoError("ENOENT", "scopes");
    const key = view.layers.map((layer) => layer.id).join("/");
    const cached = providers.get(key);
    if (cached !== undefined) return cached;
    const overlay = createOverlayProvider(
      sdk,
      {
        layers: () => view.layers,
        ownOnly: true,
        onWrite: spec.onWrite,
        ...(spec.rewriting === undefined ? {} : { rewriting: spec.rewriting }),
      },
      writtenPaths,
    );
    const provider = new sdk.SandboxVfsProvider(overlay, {
      before: (context) => {
        if (context.op === "release") return;
        const check = spec.scopes().then((views) => {
          if (
            !views.some(
              (current) =>
                current.layers[0]?.id === id &&
                current.layers.length === view.layers.length &&
                current.layers.every(
                  (layer, index) => layer.id === view.layers[index]?.id,
                ),
            )
          ) {
            throw errnoError("EACCES", context.op, context.path);
          }
        });
        void check.catch(() => undefined);
        return check;
      },
    }) as unknown as Provider;
    providers.set(key, provider);
    return provider;
  };

  const route = async (path: string) => {
    const normalized = posix.normalize(`/${path}`);
    const [slug, section, ...rest] = normalized.split("/").filter(Boolean);
    const views = await spec.scopes();
    if (slug === undefined) return { names: views.map((view) => view.slug) };
    const view = views.find((candidate) => candidate.slug === slug);
    if (view === undefined) throw errnoError("ENOENT", "scopes", path);
    if (section === undefined) return { names: ["skills"] };
    if (section !== "skills") throw errnoError("ENOENT", "scopes", path);
    const own = view.layers[0];
    if (own === undefined) throw errnoError("ENOENT", "scopes", path);
    await mkdir(own.hostPath, { recursive: true });
    return { provider: providerFor(view), path: `/${rest.join("/")}` };
  };

  const child = async (path: string, op: string) => {
    const routed = await route(path);
    if (routed.provider === undefined) throw errnoError("EROFS", op, path);
    return routed;
  };

  class ScopeSkillsProvider extends sdk.VirtualProviderClass {
    get readonly() {
      return false;
    }
    get supportsSymlinks() {
      return false;
    }
    get supportsWatch() {
      return false;
    }

    async readdir(path: string, options?: { withFileTypes?: boolean }) {
      const routed = await route(path);
      if (routed.provider !== undefined)
        return routed.provider.readdir(routed.path, options);
      return sdk.formatVirtualEntries(
        routed.names,
        options?.withFileTypes === true,
      );
    }

    async stat(path: string, options?: object) {
      const routed = await route(path);
      return routed.provider === undefined
        ? sdk.createVirtualDirStats()
        : routed.provider.stat(routed.path, options);
    }

    async lstat(path: string, options?: object) {
      return this.stat(path, options);
    }

    async access(path: string, mode?: number) {
      const routed = await route(path);
      if (routed.provider !== undefined)
        return routed.provider.access(routed.path, mode);
      if (mode !== undefined && (mode & 2) !== 0)
        throw errnoError("EROFS", "access", path);
    }

    async realpath(path: string) {
      await route(path);
      return posix.normalize(`/${path}`);
    }

    async rename(from: string, to: string) {
      return this.pair(from, to, "rename");
    }
    async link(from: string, to: string) {
      return this.pair(from, to, "link");
    }

    async pair(from: string, to: string, op: "rename" | "link") {
      const a = await child(from, op);
      const b = await child(to, op);
      if (a.provider !== b.provider) throw errnoError("EXDEV", op, to);
      return a.provider[op](a.path, b.path);
    }

    async open(path: string, flags: string, mode?: number) {
      const routed = await child(path, "open");
      return routed.provider.open(routed.path, flags, mode);
    }

    async mkdir(path: string, options?: object) {
      const routed = await child(path, "mkdir");
      return routed.provider.mkdir(routed.path, options);
    }

    async rmdir(path: string) {
      const routed = await child(path, "rmdir");
      return routed.provider.rmdir(routed.path);
    }

    async unlink(path: string) {
      const routed = await child(path, "unlink");
      return routed.provider.unlink(routed.path);
    }

    async chmod(path: string, mode: number) {
      const routed = await child(path, "chmod");
      return routed.provider.chmod(routed.path, mode);
    }

    async readlink(path: string, options?: object) {
      const routed = await child(path, "readlink");
      return routed.provider.readlink(routed.path, options);
    }

    async statfs(path: string) {
      const routed = await child(path, "statfs");
      return routed.provider.statfs(routed.path);
    }

    symlink(_target: string, path: string) {
      return Promise.reject(errnoError("EPERM", "symlink", path));
    }
  }

  return new ScopeSkillsProvider() as unknown as Provider;
}
