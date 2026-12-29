import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

import type {
  MachineBootSource,
  MachineDriver,
  MachineVm,
  MachineVmSettings,
} from "./driver.ts";

export class FakeVm implements MachineVm {
  readonly commands: string[][] = [];
  readonly files = new Map<string, Uint8Array>();
  checkpoints = 0;
  checkpointGate: Promise<void> | undefined;
  closed = 0;
  failExec = false;
  failCommand: string | undefined;
  hangCommand: string | undefined;
  running = true;
  stdout = "";

  constructor(readonly buildId: string) {}

  exec(command: readonly string[], _options?: { signal?: AbortSignal }) {
    this.commands.push([...command]);
    if (command.join(" ") === this.hangCommand) {
      return new Promise<never>(() => undefined);
    }
    return Promise.resolve(
      this.failExec || command.join(" ") === this.failCommand
        ? { exitCode: 1, stdout: "", stderr: "broken" }
        : { exitCode: 0, stdout: this.stdout, stderr: "" },
    );
  }

  writeFile(path: string, data: Uint8Array) {
    this.files.set(path, data);
    return Promise.resolve();
  }

  enableSsh() {
    return Promise.resolve({
      host: "127.0.0.1",
      port: 2222,
      user: "root",
      identityFile: "/tmp/key",
    });
  }

  isRunning() {
    return this.running;
  }

  async checkpoint(path: string) {
    this.checkpoints++;
    await (this.checkpointGate ?? Promise.resolve());
    this.running = false;
    writeFileSync(path, this.buildId);
  }

  close() {
    this.running = false;
    this.closed++;
    return Promise.resolve();
  }
}

export class FakeDriver implements MachineDriver {
  readonly boots: { source: MachineBootSource; settings: MachineVmSettings }[] =
    [];
  readonly vms: FakeVm[] = [];
  failBoot: Error | undefined;
  failSetup = false;
  failCommand: string | undefined;
  gate: Promise<void> | undefined;

  async checkpointImage(path: string) {
    return (await readFile(path, "utf8")).trim();
  }

  async boot(source: MachineBootSource, settings: MachineVmSettings) {
    this.boots.push({ source, settings });
    await (this.gate ?? Promise.resolve());
    if (this.failBoot !== undefined) throw this.failBoot;
    const vm = new FakeVm(source.imageDir.split("/").at(-1) ?? "");
    vm.failExec = this.failSetup;
    vm.failCommand = this.failCommand;
    this.vms.push(vm);
    return vm;
  }
}
