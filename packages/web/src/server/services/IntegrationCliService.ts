import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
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

type IntegrationCliOptions = {
  fetch?: CliFetch;
  arch?: MachineArch;
  now?: () => number;
};

export type IntegrationClis = {
  start(): Promise<void>;
  ready(name: string): Promise<Result<void, string>>;
};

const ARCHES: readonly MachineArch[] = ["arm64", "x64"];
const RETRY_AFTER_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const DIGEST_SUFFIX = ".sha256";

type Failure = { message: string; at: number };

declare global {
  var integrationCliMounts: Set<string> | undefined;
}

function integrationClis(kinds: Cradle["integrationKinds"]): IntegrationCli[] {
  const byName = new Map<string, IntegrationCli>();
  for (const kind of kinds) {
    if (kind.cli !== undefined && !byName.has(kind.cli.name)) {
      byName.set(kind.cli.name, kind.cli);
    }
  }
  return [...byName.values()];
}

function digestOf(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class IntegrationCliService implements IntegrationClis {
  readonly mountDir: string;
  readonly #storeDir: string;
  readonly #arch: MachineArch;
  readonly #clis: IntegrationCli[];
  readonly #fetch: CliFetch;
  readonly #now: () => number;
  readonly #stored = new Set<string>();
  readonly #published = new Set<string>();
  readonly #downloads = new Map<string, Promise<Result<void, string>>>();
  readonly #failures = new Map<string, Failure>();
  readonly #coldStart: boolean;
  #publishing: Promise<void> = Promise.resolve();
  #started: Promise<void> | undefined;

  constructor(
    private readonly deps: Deps,
    options: IntegrationCliOptions = {},
  ) {
    const root = join(deps.dataDir, "integrations");
    this.mountDir = join(root, "mount");
    this.#storeDir = join(root, "store");
    this.#arch = options.arch ?? machineArch();
    this.#clis = integrationClis(deps.integrationKinds);
    this.#fetch =
      options.fetch ??
      ((url, init) => publicFetch(url, { signal: init.signal }));
    this.#now = options.now ?? Date.now;
    globalThis.integrationCliMounts ??= new Set();
    this.#coldStart = !globalThis.integrationCliMounts.has(this.mountDir);
    globalThis.integrationCliMounts.add(this.mountDir);
    if (this.#coldStart)
      rmSync(this.mountDir, { recursive: true, force: true });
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
      if (await this.#storedIntact(cli)) this.#stored.add(cli.name);
    }
    await this.#publish(this.#coldStart);
    for (const cli of this.#clis) {
      if (!this.#stored.has(cli.name)) void this.#download(cli);
    }
  }

  async ready(name: string): Promise<Result<void, string>> {
    const cli = this.#clis.find((item) => item.name === name);
    if (cli === undefined) return err(`No integration declares ${name}.`);
    try {
      await this.start();
    } catch (error) {
      return err(unavailable(cli, message(error)));
    }
    if (this.#published.has(name)) return ok(undefined);
    const failure = this.#failures.get(name);
    if (
      failure !== undefined &&
      this.#now() - failure.at < RETRY_AFTER_MS &&
      !this.#downloads.has(name)
    ) {
      return err(unavailable(cli, failure.message));
    }
    const result = await this.#download(cli);
    return result.mapErr((reason) => unavailable(cli, reason));
  }

  #build(cli: IntegrationCli): CliBuild {
    return cli.builds[this.#arch];
  }

  #storeFolder(cli: IntegrationCli): string {
    return join(this.#storeDir, this.#arch, this.#build(cli).sha256);
  }

  #storePath(cli: IntegrationCli): string {
    return join(this.#storeFolder(cli), cli.name);
  }

  async #storedIntact(cli: IntegrationCli): Promise<boolean> {
    try {
      const path = this.#storePath(cli);
      const stats = await lstat(path);
      if (!stats.isFile()) return false;
      const recorded = await readFile(`${path}${DIGEST_SUFFIX}`, "utf8");
      const binary = await readFile(path);
      if (
        recorded !== this.#record(cli, digestOf(binary)) ||
        checkStaticElf(binary, this.#arch).isErr()
      ) {
        return false;
      }
      await chmod(path, 0o755);
      return true;
    } catch {
      return false;
    }
  }

  #record(cli: IntegrationCli, digest: string): string {
    return `${digest} ${this.#build(cli).member ?? ""}\n`;
  }

  #download(cli: IntegrationCli): Promise<Result<void, string>> {
    const running = this.#downloads.get(cli.name);
    if (running !== undefined) return running;
    const promise = this.#downloadOnce(cli).finally(() => {
      this.#downloads.delete(cli.name);
    });
    this.#downloads.set(cli.name, promise);
    return promise;
  }

  async #downloadOnce(cli: IntegrationCli): Promise<Result<void, string>> {
    let result: Result<void, string>;
    try {
      result = this.#stored.has(cli.name)
        ? ok(undefined)
        : await this.#fetchAndStore(cli);
      if (result.isOk()) {
        this.#stored.add(cli.name);
        await this.#publish(false);
        if (!this.#published.has(cli.name)) {
          result = err("it could not be published");
        }
      }
    } catch (error) {
      result = err(message(error));
    }
    if (result.isOk()) {
      this.#failures.delete(cli.name);
      this.deps.logger.info(
        { cli: cli.name, version: cli.version, arch: this.#arch },
        "Stored an integration client",
      );
    } else {
      this.#failures.set(cli.name, { message: result.error, at: this.#now() });
      this.deps.logger.error(
        { cli: cli.name, version: cli.version, reason: result.error },
        "Could not store an integration client",
      );
    }
    return result;
  }

  async #fetchAndStore(cli: IntegrationCli): Promise<Result<void, string>> {
    const build = this.#build(cli);
    const archive = await this.#fetchArchive(build.url);
    if (archive.isErr()) return err(archive.error);
    const digest = digestOf(archive.value);
    if (digest !== build.sha256) {
      return err(
        `the download has SHA-256 ${digest}, but the manifest pins ${build.sha256}`,
      );
    }
    const binary =
      build.member === undefined
        ? ok(Buffer.from(archive.value))
        : extractTarGzMember(archive.value, build.member);
    if (binary.isErr()) return err(binary.error);
    const elf = checkStaticElf(binary.value, this.#arch);
    if (elf.isErr()) return err(`${cli.name} is unusable: ${elf.error}`);
    const folder = this.#storeFolder(cli);
    const target = this.#storePath(cli);
    await mkdir(folder, { recursive: true });
    const id = randomUUID();
    const partial = join(folder, `.${cli.name}.${id}`);
    const partialDigest = join(folder, `.${cli.name}${DIGEST_SUFFIX}.${id}`);
    try {
      await writeFile(partial, binary.value, { mode: 0o755 });
      await chmod(partial, 0o755);
      await writeFile(
        partialDigest,
        this.#record(cli, digestOf(binary.value)),
        { mode: 0o644 },
      );
      await rename(partialDigest, `${target}${DIGEST_SUFFIX}`);
      await rename(partial, target);
    } finally {
      await rm(partial, { force: true });
      await rm(partialDigest, { force: true });
    }
    return ok(undefined);
  }

  async #fetchArchive(url: string): Promise<Result<Uint8Array, string>> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, DOWNLOAD_TIMEOUT_MS);
    try {
      const response = await this.#fetch(url, { signal: controller.signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return err(`the download failed with HTTP ${String(response.status)}`);
      }
      if (response.body === null) return err("the download is empty");
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_ARCHIVE_BYTES) {
          await reader.cancel().catch(() => undefined);
          return err("the download is too large");
        }
        chunks.push(value);
      }
      return ok(Buffer.concat(chunks));
    } catch (error) {
      return err(`the download failed: ${message(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  #publish(pruneGenerations: boolean): Promise<void> {
    const next = this.#publishing.then(() =>
      this.#publishNow(pruneGenerations),
    );
    this.#publishing = next.catch(() => undefined);
    return next;
  }

  async #publishNow(pruneGenerations: boolean): Promise<void> {
    const generations = join(this.mountDir, "generations");
    await mkdir(generations, { recursive: true });
    const stored = this.#clis.filter((cli) => this.#stored.has(cli.name));
    const id = randomUUID();
    const staging = join(generations, `.${id}`);
    await mkdir(staging);
    for (const cli of stored) {
      const source = this.#storePath(cli);
      const target = join(staging, cli.name);
      await link(source, target).catch(() => copyFile(source, target));
    }
    await rename(staging, join(generations, id));
    const swap = join(this.mountDir, `.bin.${id}`);
    await symlink(join("generations", id), swap);
    await rename(swap, join(this.mountDir, "bin"));
    this.#published.clear();
    for (const cli of stored) this.#published.add(cli.name);
    const current = await readlink(join(this.mountDir, "bin"));
    for (const entry of await readdir(generations)) {
      const keep =
        join("generations", entry) === current ||
        (!pruneGenerations && !entry.startsWith("."));
      if (!keep) {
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
      const files = new Set<string>();
      for (const cli of this.#clis) {
        const hash = cli.builds[arch].sha256;
        files.add(`${hash}/${cli.name}`);
        files.add(`${hash}/${cli.name}${DIGEST_SUFFIX}`);
      }
      named.set(arch, files);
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
