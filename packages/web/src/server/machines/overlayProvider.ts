import { constants as fsConstants, lstatSync, type Dirent } from "node:fs";
import { constants as osConstants } from "node:os";
import { join, posix } from "node:path";

import type { VfsHookContext } from "@earendil-works/gondolin";

import type { OverlayLayer } from "./Runner.ts";

type Gondolin = typeof import("@earendil-works/gondolin");
type Provider = InstanceType<Gondolin["RealFSProvider"]>;
type Entry = string | Dirent;

export type OverlayMountSpec = {
  layers: () => readonly OverlayLayer[];
  onWrite: (layerId: string, path: string) => void;
  rewriting?: (layerId: string, name: string) => boolean;
  ownOnly?: boolean;
};

type Route = { provider: Provider; path: string; writable: boolean };

const ERRNO = osConstants.errno;
const { W_OK } = fsConstants;

/**
 * A provider that shows the top-level folders of several host folders as one.
 * A top-level name belongs to the first layer that has a real folder with
 * that name or is rewriting it, else to the first layer. Only the first layer can be writable; a write that touches an
 * entry of another layer, or that would create an entry another layer has,
 * fails with EROFS. A write through a handle of a layer that is no longer the
 * writable first layer fails too. Symbolic links cannot be created.
 */
export function createOverlayProvider(
  sdk: Gondolin,
  spec: OverlayMountSpec,
  writtenPaths: (context: VfsHookContext) => string[],
): Provider {
  const { RealFSProvider, ReadonlyProvider, SandboxVfsProvider } = sdk;
  const providers = new Map<string, Provider>();

  const stillWritable = (layerId: string) => {
    const [first] = spec.layers();
    return first?.id === layerId && first.writable;
  };

  const layerProvider = (layer: OverlayLayer, writable: boolean): Provider => {
    const key = `${writable ? "w" : "r"}:${layer.id}:${layer.hostPath}`;
    const cached = providers.get(key);
    if (cached !== undefined) return cached;
    const real = new RealFSProvider(layer.hostPath);
    real.symlink = () => Promise.reject(errnoError("EPERM", "symlink"));
    real.symlinkSync = () => {
      throw errnoError("EPERM", "symlink");
    };
    const provider = writable
      ? (new SandboxVfsProvider(real, {
          before: (context) => {
            if (writtenPaths(context).length > 0 && !stillWritable(layer.id)) {
              throw errnoError("EROFS", context.op, context.path);
            }
          },
          after: (context) => {
            for (const changed of writtenPaths(context)) {
              spec.onWrite(layer.id, changed);
            }
          },
        }) as unknown as Provider)
      : (new SandboxVfsProvider(new ReadonlyProvider(real), {
          before: (context) => {
            if (
              context.op !== "release" &&
              !spec.layers().some((current) => current.id === layer.id)
            )
              throw errnoError("EACCES", context.op, context.path);
          },
        }) as unknown as Provider);
    providers.set(key, provider);
    return provider;
  };

  const providerAt = (all: readonly OverlayLayer[], index: number) => {
    const layer = all[index];
    if (layer === undefined) return undefined;
    const writable = index === 0 && layer.writable;
    return { provider: layerProvider(layer, writable), writable };
  };

  const ownerOf = (
    all: readonly OverlayLayer[],
    name: string,
    isFolder: (index: number) => boolean,
  ): number => {
    const index = all.findIndex(
      (layer, at) => isFolder(at) || spec.rewriting?.(layer.id, name) === true,
    );
    return index === -1 ? 0 : index;
  };

  const hostFolder =
    (all: readonly OverlayLayer[], name: string) => (index: number) => {
      const layer = all[index];
      return (
        layer !== undefined &&
        lstatOrUndefined(join(layer.hostPath, name))?.isDirectory() === true
      );
    };

  const route = (entryPath: string, syscall: string): Route | "root" => {
    const path = posix.normalize(`/${entryPath}`);
    const name = path.split("/").find((part) => part !== "");
    const all = spec.layers();
    const index =
      name === undefined ? 0 : ownerOf(all, name, hostFolder(all, name));
    if (spec.ownOnly === true && index !== 0) {
      throw errnoError("EROFS", syscall, entryPath);
    }
    const at = providerAt(all, index);
    if (at === undefined) throw errnoError("ENOENT", syscall, entryPath);
    if (name === undefined) return "root";
    return { ...at, path };
  };

  const entry = (entryPath: string, syscall: string): Route => {
    const routed = route(entryPath, syscall);
    if (routed !== "root") return routed;
    const top = providerAt(spec.layers(), 0);
    if (top === undefined) throw errnoError("ENOENT", syscall, entryPath);
    return { ...top, path: "/" };
  };

  const child = (entryPath: string, syscall: string): Route => {
    const routed = route(entryPath, syscall);
    if (routed === "root") throw errnoError("EPERM", syscall, entryPath);
    return routed;
  };

  const pair = (from: string, to: string, syscall: string) => {
    const a = child(from, syscall);
    const b = child(to, syscall);
    if (!a.writable || !b.writable || a.provider !== b.provider) {
      throw errnoError("EROFS", syscall, a.writable ? to : from);
    }
    return { provider: a.provider, from: a.path, to: b.path };
  };

  const merge = (
    all: readonly OverlayLayer[],
    lists: Dirent[][],
    types: boolean,
  ): Entry[] => {
    const folders = lists.map(
      (list) =>
        new Set(
          list.filter((item) => item.isDirectory()).map((item) => item.name),
        ),
    );
    const seen = new Set<string>();
    const merged: Dirent[] = [];
    lists.forEach((list, index) => {
      if (spec.ownOnly === true && index !== 0) return;
      for (const item of list) {
        if (seen.has(item.name)) continue;
        const owner = ownerOf(
          all,
          item.name,
          (at) => folders[at]?.has(item.name) === true,
        );
        if (owner !== index) continue;
        seen.add(item.name);
        merged.push(item);
      }
    });
    return types ? merged : merged.map((item) => item.name);
  };

  const writableAccess = (path: string, mode?: number): Route => {
    const routed = entry(path, "access");
    if (!routed.writable && mode !== undefined && (mode & W_OK) !== 0) {
      throw errnoError("EROFS", "access", path);
    }
    return routed;
  };

  const withTypes = (options?: object) =>
    options !== undefined &&
    "withFileTypes" in options &&
    options.withFileTypes === true;

  class OverlayProvider extends sdk.VirtualProviderClass {
    get readonly() {
      return false;
    }

    get supportsSymlinks() {
      return false;
    }

    get supportsWatch() {
      return false;
    }

    async open(path: string, flags: string, mode?: number) {
      const { provider, path: inner } = entry(path, "open");
      return provider.open(inner, flags, mode);
    }

    openSync(path: string, flags: string, mode?: number) {
      const { provider, path: inner } = entry(path, "open");
      return provider.openSync(inner, flags, mode);
    }

    async stat(path: string, options?: object) {
      const { provider, path: inner } = entry(path, "stat");
      return provider.stat(inner, options);
    }

    statSync(path: string, options?: object) {
      const { provider, path: inner } = entry(path, "stat");
      return provider.statSync(inner, options);
    }

    async lstat(path: string, options?: object) {
      const { provider, path: inner } = entry(path, "lstat");
      return provider.lstat(inner, options);
    }

    lstatSync(path: string, options?: object) {
      const { provider, path: inner } = entry(path, "lstat");
      return provider.lstatSync(inner, options);
    }

    async readdir(path: string, options?: object) {
      const routed = route(path, "readdir");
      if (routed !== "root") {
        return routed.provider.readdir(routed.path, options) as Promise<
          Entry[]
        >;
      }
      const all = spec.layers();
      const lists = await Promise.all(
        all.map(async (_, index) => {
          const at = providerAt(all, index);
          if (at === undefined) return [];
          return (await at.provider
            .readdir("/", { withFileTypes: true })
            .catch(() => [])) as Dirent[];
        }),
      );
      return merge(all, lists, withTypes(options));
    }

    readdirSync(path: string, options?: object) {
      const routed = route(path, "readdir");
      if (routed !== "root") {
        return routed.provider.readdirSync(routed.path, options) as Entry[];
      }
      const all = spec.layers();
      const lists = all.map((_, index) => {
        const at = providerAt(all, index);
        try {
          return at === undefined
            ? []
            : (at.provider.readdirSync("/", {
                withFileTypes: true,
              }) as Dirent[]);
        } catch {
          return [];
        }
      });
      return merge(all, lists, withTypes(options));
    }

    async mkdir(path: string, options?: object) {
      const { provider, path: inner } = child(path, "mkdir");
      return provider.mkdir(inner, options);
    }

    mkdirSync(path: string, options?: object) {
      const { provider, path: inner } = child(path, "mkdir");
      return provider.mkdirSync(inner, options);
    }

    async rmdir(path: string) {
      const { provider, path: inner } = child(path, "rmdir");
      return provider.rmdir(inner);
    }

    rmdirSync(path: string) {
      const { provider, path: inner } = child(path, "rmdir");
      provider.rmdirSync(inner);
    }

    async unlink(path: string) {
      const { provider, path: inner } = child(path, "unlink");
      return provider.unlink(inner);
    }

    unlinkSync(path: string) {
      const { provider, path: inner } = child(path, "unlink");
      provider.unlinkSync(inner);
    }

    async rename(oldPath: string, newPath: string) {
      const { provider, from, to } = pair(oldPath, newPath, "rename");
      return provider.rename(from, to);
    }

    renameSync(oldPath: string, newPath: string) {
      const { provider, from, to } = pair(oldPath, newPath, "rename");
      provider.renameSync(from, to);
    }

    async link(existingPath: string, newPath: string) {
      const { provider, from, to } = pair(existingPath, newPath, "link");
      return provider.link(from, to);
    }

    linkSync(existingPath: string, newPath: string) {
      const { provider, from, to } = pair(existingPath, newPath, "link");
      provider.linkSync(from, to);
    }

    async chmod(path: string, mode: number) {
      const { provider, path: inner } = child(path, "chmod");
      return provider.chmod(inner, mode);
    }

    chmodSync(path: string, mode: number) {
      const { provider, path: inner } = child(path, "chmod");
      provider.chmodSync(inner, mode);
    }

    async readlink(path: string, options?: object) {
      const { provider, path: inner } = child(path, "readlink");
      return provider.readlink(inner, options);
    }

    readlinkSync(path: string, options?: object) {
      const { provider, path: inner } = child(path, "readlink");
      return provider.readlinkSync(inner, options);
    }

    symlink(_target: string, path: string) {
      return Promise.reject(errnoError("EPERM", "symlink", path));
    }

    symlinkSync(_target: string, path: string) {
      throw errnoError("EPERM", "symlink", path);
    }

    async realpath(path: string, options?: object) {
      const routed = route(path, "realpath");
      if (routed === "root") return "/";
      return routed.provider.realpath(routed.path, options);
    }

    realpathSync(path: string, options?: object) {
      const routed = route(path, "realpath");
      if (routed === "root") return "/";
      return routed.provider.realpathSync(routed.path, options);
    }

    async access(path: string, mode?: number) {
      const { provider, path: inner } = writableAccess(path, mode);
      return provider.access(inner, mode);
    }

    accessSync(path: string, mode?: number) {
      const { provider, path: inner } = writableAccess(path, mode);
      provider.accessSync(inner, mode);
    }

    async statfs(path: string) {
      const { provider, path: inner } = entry(path, "statfs");
      return provider.statfs(inner);
    }

    watch(path: string) {
      throw errnoError("ENOSYS", "watch", path);
    }

    watchAsync(path: string) {
      throw errnoError("ENOSYS", "watch", path);
    }

    watchFile(path: string) {
      throw errnoError("ENOSYS", "watchFile", path);
    }

    unwatchFile() {
      return undefined;
    }
  }

  return new OverlayProvider() as unknown as Provider;
}

function lstatOrUndefined(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

export function errnoError(
  code: keyof typeof ERRNO,
  syscall: string,
  path?: string,
): Error {
  return Object.assign(
    new Error(
      path === undefined
        ? `${code}: ${syscall}`
        : `${code}: ${syscall} '${path}'`,
    ),
    {
      code,
      errno: ERRNO[code],
      syscall,
      ...(path === undefined ? {} : { path }),
    },
  );
}
