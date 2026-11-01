import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { MachinePaths } from "./paths.ts";

export const SPECIAL_MODES_FILE = "special-modes.txt";

export type MachineArch = "arm64" | "x64";

export function machineArch(): MachineArch {
  return process.arch === "arm64" ? "arm64" : "x64";
}

export type SpecialMode = { mode: string; path: string };

type ImagePaths = Pick<MachinePaths, "images" | "currentImageFile">;

type BuildContext = { dir: string; dockerfile: string; custom: boolean };

export function machineBuildContext(
  paths: Pick<MachinePaths, "customImageDir">,
  repositoryContext: string,
): BuildContext {
  const customDockerfile = join(paths.customImageDir, "Dockerfile");
  if (
    statSync(customDockerfile, { throwIfNoEntry: false })?.isFile() === true
  ) {
    return {
      dir: paths.customImageDir,
      dockerfile: customDockerfile,
      custom: true,
    };
  }
  return {
    dir: repositoryContext,
    dockerfile: join(repositoryContext, "Dockerfile"),
    custom: false,
  };
}

export function imageDirectory(paths: ImagePaths, buildId: string): string {
  return join(paths.images, buildId);
}

export function imageExists(paths: ImagePaths, buildId: string): boolean {
  return existsSync(join(imageDirectory(paths, buildId), "manifest.json"));
}

export function readCurrentImage(paths: ImagePaths): string | undefined {
  if (!existsSync(paths.currentImageFile)) return undefined;
  const buildId = readFileSync(paths.currentImageFile, "utf8").trim();
  return buildId === "" ? undefined : buildId;
}

export function parseSpecialModes(text: string): SpecialMode[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const match = /^([0-7]{3,4}) (\/[\w.+/-]+)$/.exec(line);
      if (match?.[1] === undefined || match[2] === undefined) {
        throw new Error(`Invalid special mode line: ${line}`);
      }
      return { mode: match[1], path: match[2] };
    });
}

export function readSpecialModes(imageDir: string): SpecialMode[] {
  const file = join(imageDir, SPECIAL_MODES_FILE);
  return existsSync(file) ? parseSpecialModes(readFileSync(file, "utf8")) : [];
}
