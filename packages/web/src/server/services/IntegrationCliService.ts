import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import {
  checkStaticElf,
  extractTarGzMember,
} from "@/server/integrations/cliArchive";
import {
  type CliBuild,
  type IntegrationCli,
  INTEGRATIONS_GUEST_PATH,
} from "@/server/integrations/clis";
import { machineArch, type MachineArch } from "@/server/machines/images";
import { publicFetch } from "@/server/triggers/hosts";

type Deps = Pick<Cradle, "dataDir" | "runner" | "logger" | "integrationKinds">;

export type CliFetch = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<Response>;

export type IntegrationCliOptions = {
  fetch?: CliFetch;
  arch?: MachineArch;
  now?: () => number;
};

const ARCHES: readonly MachineArch[] = ["arm64", "x64"];
const RETRY_AFTER_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

type Failure = { message: string; at: number };

export function integrationClis(
  kinds: Cradle["integrationKinds"],
): IntegrationCli[] {
  const byName = new Map<string, IntegrationCli>();
  for (const kind of kinds) {
    if (kind.cli !== undefined && !byName.has(kind.cli.name)) {
      byName.set(kind.cli.name, kind.cli);
    }
  }
  return [...byName.values()];
}

export type IntegrationClis = {
  start(): Promise<void>;
  ready(name: string): Promise<Result<void, string>>;
};

export class IntegrationCliService implements IntegrationClis {
  readonly root: string;
  readonly mountDir: string;
  readonly #storeDir: string;
  readonly #arch: MachineArch;
  readonly #clis: IntegrationCli[];
  readonly #fetch: CliFetch;
  readonly #now: () => number;
  readonly #available = new Set<string>();
  readonly #downloads = new Map<string, Promise<Result<void, string>>>();
  readonly #failures = new Map<string, Failure>();
  #publishing: Promise<void> = Promise.resolve();
  #started: Promise<void> | undefined;

  constructor(
    private readonly deps: Deps,
    options: IntegrationCliOptions = {},
  ) {
    this.root = join(deps.dataDir, "integrations");
    this.mountDir = join(this.root, "mount");
    this.#storeDir = join(this.root, "store");
    this.#arch = options.arch ?? machineArch();
    this.#clis = integrationClis(deps.integrationKinds);
    this.#fetch =
      options.fetch ??
      ((url, init) => publicFetch(url, { signal: init.signal }));
    this.#now = options.now ?? Date.now;
    mkdirSync(this.mountDir, { recursive: true });
    deps.runner.setSharedMount(INTEGRATIONS_GUEST_PATH, {
      hostPath: this.mountDir,
      readOnly: true,
    });
  }

  start(): Promise<void> {
    this.#started ??= this.#start().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  async #start(): Promise<void> {
    await mkdir(this.#storeDir, { recursive: true });
    await this.#removeUnnamed();
    for (const cli of this.#clis) {
      if (existsSync(this.#storePath(cli, this.#build(cli)))) {
        this.#available.add(cli.name);
      }
    }
    await this.#publish();
    for (const cli of this.#clis) {
      if (!this.#available.has(cli.name)) void this.#download(cli);
    }
  }

  async ready(name: string): Promise<Result<void, string>> {
    const cli = this.#clis.find((item) => item.name === name);
    if (cli === undefined) return err(`No integration declares ${name}.`);
    await this.start().catch(() => undefined);
    if (this.#available.has(name)) return ok(undefined);
    const failure = this.#failures.get(name);
    if (
      failure !== undefined &&
      this.#now() - failure.at < RETRY_AFTER_MS &&
      !this.#downloads.has(name)
    ) {
      return err(unavailable(cli, failure.message));
    }
    const result = await this.#download(cli);
    return result.mapErr((message) => unavailable(cli, message));
  }

  #build(cli: IntegrationCli): CliBuild {
    return cli.builds[this.#arch];
  }

  #storePath(cli: IntegrationCli, build: CliBuild) {
    return join(this.#storeDir, this.#arch, build.sha256, cli.name);
  }

  #download(cli: IntegrationCli): Promise<Result<void, string>> {
    const running = this.#downloads.get(cli.name);
    if (running !== undefined) return running;
    const promise = this.#fetchAndStore(cli)
      .catch((error: unknown): Result<void, string> =>
        err(error instanceof Error ? error.message : String(error)),
      )
      .then(async (result) => {
        if (result.isOk()) {
          this.#failures.delete(cli.name);
          this.#available.add(cli.name);
          await this.#publish();
          this.deps.logger.info(
            { cli: cli.name, version: cli.version, arch: this.#arch },
            "Stored an integration client",
          );
        } else {
          this.#failures.set(cli.name, {
            message: result.error,
            at: this.#now(),
          });
          this.deps.logger.error(
            { cli: cli.name, version: cli.version, reason: result.error },
            "Could not store an integration client",
          );
        }
        return result;
      })
      .finally(() => {
        this.#downloads.delete(cli.name);
      });
    this.#downloads.set(cli.name, promise);
    return promise;
  }

  async #fetchAndStore(cli: IntegrationCli): Promise<Result<void, string>> {
    const build = this.#build(cli);
    const response = await this.#fetch(build.url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      return err(`the download failed with HTTP ${String(response.status)}`);
    }
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > MAX_ARCHIVE_BYTES) return err("the download is too large");
    const archive = new Uint8Array(await response.arrayBuffer());
    if (archive.length > MAX_ARCHIVE_BYTES) {
      return err("the download is too large");
    }
    const digest = createHash("sha256").update(archive).digest("hex");
    if (digest !== build.sha256) {
      return err(
        `the download has SHA-256 ${digest}, but the manifest pins ${build.sha256}`,
      );
    }
    const binary =
      build.member === undefined
        ? ok(Buffer.from(archive))
        : extractTarGzMember(archive, build.member);
    if (binary.isErr()) return err(binary.error);
    const elf = checkStaticElf(binary.value, this.#arch);
    if (elf.isErr()) return err(`${cli.name} is unusable: ${elf.error}`);
    const target = this.#storePath(cli, build);
    const folder = join(this.#storeDir, this.#arch, build.sha256);
    await mkdir(folder, { recursive: true });
    const partial = join(folder, `.${cli.name}.${randomUUID()}`);
    try {
      await writeFile(partial, binary.value, { mode: 0o755 });
      await chmod(partial, 0o755);
      await rename(partial, target);
    } finally {
      await rm(partial, { force: true });
    }
    return ok(undefined);
  }

  #publish(): Promise<void> {
    const next = this.#publishing.then(() => this.#publishNow());
    this.#publishing = next.catch(() => undefined);
    return next;
  }

  async #publishNow(): Promise<void> {
    const generations = join(this.mountDir, "generations");
    await mkdir(generations, { recursive: true });
    const available = this.#clis.filter((cli) => this.#available.has(cli.name));
    const id = createHash("sha256")
      .update(
        available
          .map((cli) => `${cli.name}:${this.#build(cli).sha256}`)
          .join("\n"),
      )
      .digest("hex")
      .slice(0, 16);
    const generation = join(generations, id);
    const bin = join(this.mountDir, "bin");
    const current = await readlink(bin).catch(() => undefined);
    if (current !== join("generations", id) || !existsSync(generation)) {
      const staging = join(generations, `.${id}.${randomUUID()}`);
      await mkdir(staging);
      for (const cli of available) {
        const source = this.#storePath(cli, this.#build(cli));
        const target = join(staging, cli.name);
        await link(source, target).catch(() => copyFile(source, target));
      }
      await rm(generation, { recursive: true, force: true });
      await rename(staging, generation);
      const swap = join(this.mountDir, `.bin.${randomUUID()}`);
      await symlink(join("generations", id), swap);
      await rename(swap, bin);
    }
    for (const entry of await readdir(generations)) {
      if (entry !== id) {
        await rm(join(generations, entry), { recursive: true, force: true });
      }
    }
    for (const entry of await readdir(this.mountDir)) {
      if (entry !== "bin" && entry !== "generations") {
        await rm(join(this.mountDir, entry), { recursive: true, force: true });
      }
    }
  }

  async #removeUnnamed(): Promise<void> {
    const named = new Map<string, Set<string>>();
    for (const arch of ARCHES) {
      named.set(
        arch,
        new Set(
          this.#clis.map((cli) => `${cli.builds[arch].sha256}/${cli.name}`),
        ),
      );
    }
    for (const entry of await readdir(this.#storeDir)) {
      const wanted = named.get(entry);
      const archDir = join(this.#storeDir, entry);
      if (wanted === undefined) {
        await rm(archDir, { recursive: true, force: true });
        continue;
      }
      for (const hash of await readdir(archDir)) {
        const hashDir = join(archDir, hash);
        const files = await readdir(hashDir).catch(() => []);
        for (const file of files) {
          if (!wanted.has(`${hash}/${file}`)) {
            await rm(join(hashDir, file), { recursive: true, force: true });
          }
        }
        if ((await readdir(hashDir).catch(() => [])).length === 0) {
          await rm(hashDir, { recursive: true, force: true });
        }
      }
    }
  }
}

function unavailable(cli: IntegrationCli, reason: string): string {
  return `The ${cli.name} ${cli.version} client is not available: ${reason}. The server retries the download on a later call.`;
}
