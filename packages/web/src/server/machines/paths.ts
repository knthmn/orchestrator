import { join, resolve } from "node:path";

export type MachinePaths = {
  dataDir: string;
  settingsFile: string;
  customImageDir: string;
  root: string;
  images: string;
  currentImageFile: string;
  owners: string;
  bin: string;
  lockFile: string;
  gondolin: {
    images: string;
    helpers: string;
    sessions: string;
    certs: string;
    buildCache: string;
  };
  temp: string;
};

export type OwnerPaths = {
  rootDisk: string;
  orphanedRootDisk: string;
  work: string;
  workDisk: string;
  newWorkDisk: string;
  workDiskBin: string;
};

const OWNER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function machinePaths(dataDir: string): MachinePaths {
  const absolute = resolve(dataDir);
  const root = join(absolute, "machines");
  const gondolin = join(root, "gondolin");
  return {
    dataDir: absolute,
    settingsFile: join(absolute, "machines.json"),
    customImageDir: join(absolute, "machine"),
    root,
    images: join(root, "images"),
    currentImageFile: join(root, "images", "current"),
    owners: join(root, "owners"),
    bin: join(root, "bin"),
    lockFile: join(root, "server.pid"),
    gondolin: {
      images: join(gondolin, "images"),
      helpers: join(gondolin, "helpers"),
      sessions: join(gondolin, "sessions"),
      certs: join(gondolin, "certs"),
      buildCache: join(gondolin, "build-cache"),
    },
    temp: join(root, "tmp"),
  };
}

export function assertValidOwner(owner: string): void {
  if (!OWNER_PATTERN.test(owner)) {
    throw new Error(`Invalid machine owner: ${JSON.stringify(owner)}`);
  }
}

export function ownerPaths(paths: MachinePaths, owner: string): OwnerPaths {
  assertValidOwner(owner);
  const dir = join(paths.owners, owner);
  return {
    rootDisk: join(dir, "root.qcow2"),
    orphanedRootDisk: join(dir, "root.qcow2.orphaned"),
    work: join(dir, "work"),
    workDisk: join(dir, "work.img"),
    newWorkDisk: join(dir, "work.img.new"),
    workDiskBin: join(dir, "bin"),
  };
}
