import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { configureGondolinState } from "./gondolinState.ts";
import {
  imageDirectory,
  machineBuildContext,
  parseSpecialModes,
  readCurrentImage,
  SPECIAL_MODES_FILE,
} from "./images.ts";
import { machinePaths } from "./paths.ts";

const IMAGE_TAG = "agent-orchestrator-machine:latest";
const repositoryContext = fileURLToPath(
  new URL("../../../machine", import.meta.url),
);

const dataDir = process.env["DATA_DIR"];
if (dataDir === undefined || dataDir.trim() === "") {
  throw new Error("DATA_DIR must be set to build the machine image");
}

const paths = machinePaths(dataDir);
const context = machineBuildContext(paths, repositoryContext);
configureGondolinState(paths);
mkdirSync(paths.gondolin.buildCache, { recursive: true });
process.env["XDG_CACHE_HOME"] = paths.gondolin.buildCache;
const workDir = mkdtempSync(join(paths.temp, "image-build-"));
process.on("exit", () => {
  rmSync(workDir, { recursive: true, force: true });
});
process.env["TMPDIR"] = workDir;
const { buildAssets, getDefaultArch } =
  await import("@earendil-works/gondolin");

function print(line: string) {
  process.stdout.write(`${line}\n`);
}

const arch = getDefaultArch();
const platform = arch === "aarch64" ? "linux/arm64" : "linux/amd64";

print(
  `Building ${IMAGE_TAG} for ${platform} from ${context.custom ? context.dockerfile : "the repository's Dockerfile"}`,
);
execFileSync(
  "docker",
  [
    "build",
    "--platform",
    platform,
    "-t",
    IMAGE_TAG,
    "-f",
    context.dockerfile,
    context.dir,
  ],
  { stdio: "inherit" },
);

const specialModes = execFileSync(
  "docker",
  [
    "run",
    "--rm",
    "--platform",
    platform,
    "--entrypoint",
    "find",
    IMAGE_TAG,
    "/",
    "-xdev",
    "(",
    "-type",
    "f",
    "-o",
    "-type",
    "d",
    ")",
    "-perm",
    "/7000",
    "-exec",
    "stat",
    "-c",
    "%a %n",
    "{}",
    "+",
  ],
  { encoding: "utf8" },
);
parseSpecialModes(specialModes);

const outputDir = join(workDir, "assets");
const result = await buildAssets(
  {
    arch,
    distro: "alpine",
    oci: { image: IMAGE_TAG, platform, pullPolicy: "never" },
    rootfs: { label: "gondolin-root" },
  },
  { outputDir, workDir: join(workDir, "work") },
);
const buildId = result.manifest.buildId;
if (buildId === undefined) {
  throw new Error("The machine image has no build ID");
}
writeFileSync(join(outputDir, SPECIAL_MODES_FILE), specialModes);

const target = imageDirectory(paths, buildId);
if (existsSync(target)) {
  print(`Image ${buildId} already exists`);
} else {
  mkdirSync(paths.images, { recursive: true });
  renameSync(outputDir, target);
  print(`Built image ${buildId}`);
}

const previous = readCurrentImage(paths);
writeFileSync(paths.currentImageFile, `${buildId}\n`);
if (previous !== undefined && previous !== buildId) {
  print(
    `Existing machines keep their old image. To move a machine to the new image, stop the server and delete its disk in ${paths.owners}/<owner>/root.qcow2.`,
  );
}
