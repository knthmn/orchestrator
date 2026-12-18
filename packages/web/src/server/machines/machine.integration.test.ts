// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { registerEnvConformance } from "@earendil-works/pi-durable/testing";
import { ok } from "neverthrow";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { GondolinRunner } from "@/server/machines/GondolinRunner";
import { stopOrphanedVms } from "@/server/machines/leftovers";
import {
  machinePaths,
  type MachinePaths,
  ownerPaths,
} from "@/server/machines/paths";
import type { MachineSettings } from "@/server/machines/settings";

const enabled = process.env["MACHINE_IT"] === "1";
const sourceDataDir = resolve(process.env["MACHINE_IT_DATA_DIR"] ?? "data");
const context = BACKGROUND_CONTEXT;
const timeout = 300_000;

async function run(env: ExecutionEnv, command: string) {
  let output = "";
  const result = await env.exec(
    command,
    { onOutput: (text) => (output += text) },
    context,
  );
  if (!result.ok) throw result.error;
  return { exitCode: result.value.exitCode, output };
}

describe.skipIf(!enabled)("machines on real VMs", () => {
  let dataDir: string;
  let paths: MachinePaths;
  let readOnlyDir: string;
  let readWriteDir: string;
  let settings: MachineSettings;
  let runner: GondolinRunner;
  let echoServer: Server;

  function newRunner() {
    return new GondolinRunner({
      logger: pino({ level: process.env["MACHINE_IT_LOG"] ?? "silent" }),
      paths,
      settings: () => ok(settings),
      workspace: (owner) =>
        Promise.resolve(owner.startsWith("disk-") ? "disk" : "host"),
    });
  }

  beforeAll(async () => {
    dataDir = await realpath(await mkdtemp(join(tmpdir(), "machine-it-")));
    paths = machinePaths(dataDir);
    await mkdir(paths.root, { recursive: true });
    await symlink(machinePaths(sourceDataDir).images, paths.images);
    readOnlyDir = join(dataDir, "host-ro");
    readWriteDir = join(dataDir, "host-rw");
    await mkdir(readOnlyDir);
    await mkdir(readWriteDir);
    await writeFile(join(readOnlyDir, "hello.txt"), "from the host\n");
    echoServer = createServer((socket) => {
      socket.write("ready\n");
      socket.pipe(socket);
    });
    await new Promise<void>((done) => {
      echoServer.listen(0, "127.0.0.1", done);
    });
    const address = echoServer.address();
    if (address === null || typeof address === "string") {
      throw new Error("The echo server has no port");
    }
    settings = {
      memory: "1G",
      cpus: 2,
      diskSize: "8G",
      workDiskSize: "1G",
      idleStopMinutes: 10,
      allowSoftwareEmulation: false,
      mounts: [
        { hostPath: readOnlyDir, guestPath: "/mnt/ro", readOnly: true },
        { hostPath: readWriteDir, guestPath: "/mnt/rw", readOnly: false },
      ],
      services: { "echo.test:7000": `127.0.0.1:${String(address.port)}` },
    };
    runner = newRunner();
  }, timeout);

  afterAll(async () => {
    await runner.close();
    echoServer.close();
    await rm(dataDir, { recursive: true, force: true });
  }, timeout);

  registerEnvConformance(
    { describe, expect, it },
    "machine env",
    async (use) => {
      const scratch = `/tmp/conformance-${String(Date.now())}`;
      const env = runner.env("conformance", "/work");
      await run(env, `mkdir -p ${scratch}`);
      env.cwd = scratch;
      await use(env);
    },
    { listFiles: true },
  );

  it(
    "runs commands in /work with the image's tools",
    async () => {
      const env = runner.env("agent-a", "/work");

      const { output } = await run(
        env,
        "pwd && node --version && git --version && echo hi > note.txt",
      );

      expect(output).toMatch(/^\/work\nv\d+/);
      expect(
        await readFile(
          join(paths.owners, "agent-a", "work", "note.txt"),
          "utf8",
        ),
      ).toBe("hi\n");
    },
    timeout,
  );

  it(
    "mounts only the work folder and the configured mounts",
    async () => {
      const env = runner.env("agent-a", "/work");

      const ro = await run(env, "cat /mnt/ro/hello.txt; touch /mnt/ro/x");
      const rw = await run(env, "echo written > /mnt/rw/out.txt");
      const mounts = await run(
        env,
        "awk '$3 == \"fuse.sandboxfs\" { print $2 }' /proc/mounts | sort",
      );
      const host = await run(
        env,
        `ls ${dataDir} /Users /home/${process.env["USER"] ?? "nobody"} 2>&1; true`,
      );

      expect(ro.output).toContain("from the host");
      expect(ro.output).toContain("Read-only file system");
      expect(rw.exitCode).toBe(0);
      expect(await readFile(join(readWriteDir, "out.txt"), "utf8")).toBe(
        "written\n",
      );
      expect(mounts.output.trim().split("\n")).toEqual([
        "/data",
        "/etc/gondolin",
        "/etc/gondolin/mitm",
        "/mnt/ro",
        "/mnt/rw",
        "/work",
      ]);
      expect(host.output).not.toContain("host-ro");
      expect(host.output.match(/No such file or directory/g)).toHaveLength(3);
    },
    timeout,
  );

  it(
    "shows an overlay mount, reports writes in its own layer and shows host changes",
    async () => {
      const ownDir = join(dataDir, "skills", "own");
      const rootDir = join(dataDir, "skills", "root");
      await mkdir(ownDir, { recursive: true });
      await mkdir(join(rootDir, "org"), { recursive: true });
      await writeFile(join(rootDir, "org", "SKILL.md"), "org steps\n");
      const writes: [string, string, string][] = [];
      const shared = newRunner();
      shared.setSharedMount("/skills", {
        prepare: () => Promise.resolve(),
        layers: () => [
          { id: "own", hostPath: ownDir, writable: true },
          { id: "root", hostPath: rootDir, writable: false },
        ],
        onWrite: (owner, layerId, path) => {
          writes.push([owner, layerId, path]);
        },
      });
      try {
        const env = shared.env("agent-s", "/work");
        await run(
          env,
          "mkdir -p /skills/deploy && echo steps > /skills/deploy/SKILL.md",
        );
        expect(await readFile(join(ownDir, "deploy", "SKILL.md"), "utf8")).toBe(
          "steps\n",
        );
        expect(writes).toContainEqual(["agent-s", "own", "/deploy/SKILL.md"]);
        const link = await run(
          env,
          "ln -s /etc/passwd /skills/deploy/link 2>&1; echo $?",
        );
        expect(link.output).not.toMatch(/^0$/m);
        expect(existsSync(join(ownDir, "deploy", "link"))).toBe(false);

        const inherited = await run(
          env,
          [
            "cat /skills/org/SKILL.md",
            "echo x > /skills/org/SKILL.md 2>/dev/null; echo write=$?",
            "rm -rf /skills/org 2>/dev/null; echo rm=$?",
            "mv /skills/deploy /skills/org 2>/dev/null; echo mv=$?",
          ].join("; "),
        );
        expect(inherited.output).toContain("org steps\n");
        expect(inherited.output).not.toMatch(/(write|rm|mv)=0/);
        expect(await readFile(join(rootDir, "org", "SKILL.md"), "utf8")).toBe(
          "org steps\n",
        );
        expect(existsSync(join(ownDir, "deploy", "SKILL.md"))).toBe(true);

        await writeFile(join(ownDir, "deploy", "SKILL.md"), "from the host\n");
        await mkdir(join(rootDir, "other"));
        const seen = await run(env, "cat /skills/deploy/SKILL.md; ls /skills");
        expect(seen.output).toBe("from the host\ndeploy\norg\nother\n");
      } finally {
        await shared.close();
      }
    },
    timeout,
  );

  it(
    "shows files added after start in a read-only shared mount",
    async () => {
      const attachmentsDir = join(dataDir, "attachments");
      await mkdir(attachmentsDir);
      const shared = newRunner();
      shared.setSharedMount("/attachments", {
        hostPath: attachmentsDir,
        readOnly: true,
      });
      try {
        const env = shared.env("agent-u", "/work");
        await run(env, "ls /attachments");
        await mkdir(join(attachmentsDir, "a1"));
        await writeFile(join(attachmentsDir, "a1", "notes.txt"), "hello\n");
        const seen = await run(env, "cat /attachments/a1/notes.txt");
        expect(seen.output).toBe("hello\n");
        const write = await run(
          env,
          "echo x > /attachments/a1/notes.txt 2>&1; echo $?; rm /attachments/a1/notes.txt 2>&1; echo $?",
        );
        expect(write.output).not.toMatch(/^0$/m);
        expect(
          await readFile(join(attachmentsDir, "a1", "notes.txt"), "utf8"),
        ).toBe("hello\n");
      } finally {
        await shared.close();
      }
    },
    timeout,
  );

  it(
    "reaches public HTTPS but not the host's private addresses",
    async () => {
      const env = runner.env("agent-a", "/work");

      const result = await run(
        env,
        [
          "curl -sS -m 20 -o /dev/null -w '%{http_code}\\n' https://example.com",
          "curl -sS -m 5 http://10.0.2.2:5432 2>&1 | head -1",
          "curl -sS -m 5 http://192.168.1.1 2>&1 | head -1",
        ].join("; "),
      );

      const lines = result.output.trim().split("\n");
      expect(lines[0]).toBe("200");
      expect(lines[1]).toContain("blocked by policy");
      expect(lines[2]).toContain("blocked by policy");
    },
    timeout,
  );

  it(
    "reaches a mapped host service by its guest name",
    async () => {
      const env = runner.env("agent-a", "/work");

      const result = await run(
        env,
        "exec 3<>/dev/tcp/echo.test/7000; timeout 10 head -1 <&3; echo ping >&3; timeout 10 head -1 <&3",
      );

      expect(result).toEqual({ exitCode: 0, output: "ready\nping\n" });
    },
    timeout,
  );

  it(
    "binds the balloon driver to a free page reporting device",
    async () => {
      const env = runner.env("agent-a", "/work");

      const result = await run(
        env,
        "for d in /sys/bus/virtio/drivers/virtio_balloon/virtio*; do cut -c6 $d/features; done",
      );

      expect(result).toEqual({ exitCode: 0, output: "1\n" });
    },
    timeout,
  );

  it(
    "saves the disk when the VM is killed during a call and starts from it",
    async () => {
      await runner.close();
      const crashing = newRunner();
      try {
        const env = crashing.env("agent-k", "/work");
        await run(env, "echo before > /root/before-crash");
        const firstBoot = (
          await run(env, "cat /proc/sys/kernel/random/boot_id")
        ).output.trim();
        const busy = run(env, "sleep 600").catch(() => undefined);
        await new Promise((done) => setTimeout(done, 45_000));

        const killed = stopOrphanedVms(paths.images);
        expect(killed.length).toBeGreaterThan(0);
        await busy;
        const after = await run(
          env,
          "cat /root/before-crash; cat /proc/sys/kernel/random/boot_id",
        );

        const [kept, secondBoot] = after.output.trim().split("\n");
        expect(kept).toBe("before");
        expect(secondBoot).not.toBe(firstBoot);
      } finally {
        await crashing.close();
        runner = newRunner();
      }
    },
    timeout,
  );

  it(
    "keeps /work on a work disk across a stop, a VM kill and a root reset",
    async () => {
      const owner = "disk-a";
      const files = ownerPaths(paths, owner);
      const env = () => runner.env(owner, "/work");
      const first = await run(
        env(),
        "pwd; awk '$2 == \"/work\" { print $1, $3 }' /proc/mounts; echo one > one; sync",
      );
      expect(first.output).toMatch(/^\/work\n\/dev\/vd[b-z] ext4\n$/);
      expect(existsSync(files.work)).toBe(false);
      expect(existsSync(files.workDisk)).toBe(true);
      const second = spawnSync(
        "qemu-io",
        ["-f", "raw", "-c", "write 0 512", files.workDisk],
        { encoding: "utf8" },
      );
      expect(second.status).not.toBe(0);
      expect(second.stderr).toContain('Failed to get "write" lock');

      await runner.stop(owner);
      expect((await run(env(), "cat one; echo two > two; sync")).output).toBe(
        "one\n",
      );

      const busy = run(env(), "sleep 600").catch(() => undefined);
      await new Promise((done) => setTimeout(done, 1000));
      expect(stopOrphanedVms(paths.images).length).toBeGreaterThan(0);
      await busy;
      expect((await run(env(), "cat one two")).output).toBe("one\ntwo\n");

      expect(await runner.reset(owner, { deleteWork: false })).toBe("reset");
      expect((await run(env(), "cat one two")).output).toBe("one\ntwo\n");

      expect(await runner.reset(owner, { deleteWork: true })).toBe("reset");
      expect(existsSync(files.workDisk)).toBe(false);
      expect((await run(env(), "ls -A /work")).output).toBe("lost+found\n");
    },
    timeout,
  );

  it(
    "refuses to start a saved machine whose work disk is missing",
    async () => {
      const owner = "disk-b";
      const files = ownerPaths(paths, owner);
      await run(runner.env(owner, "/work"), "true");
      await runner.stop(owner);
      await rm(files.workDisk);
      await mkdir(files.work);

      const result = await runner.env(owner, "/work").exec("true", {}, context);

      expect(result.ok).toBe(false);
      expect(String(result.ok ? "" : result.error)).toContain("its /work disk");
      expect(existsSync(files.workDisk)).toBe(false);
    },
    timeout,
  );

  it(
    "keeps each owner's disk apart and saves it across a restart",
    async () => {
      const a = runner.env("agent-a", "/work");
      const b = runner.env("agent-b", "/work");
      const install = await run(
        a,
        "apt-get update -qq && apt-get install -y -qq sl && echo kept > /tmp/marker",
      );
      expect(install, install.output).toMatchObject({ exitCode: 0 });

      expect((await run(b, "test -e /usr/games/sl; echo $?")).output).toBe(
        "1\n",
      );
      expect((await run(b, "cat /tmp/marker 2>&1")).output).toContain(
        "No such file",
      );

      await runner.close();
      expect(existsSync(join(paths.owners, "agent-a", "root.qcow2"))).toBe(
        true,
      );
      runner = newRunner();
      const again = runner.env("agent-a", "/work");

      expect(
        (
          await run(
            again,
            "test -e /usr/games/sl; echo $?; cat /tmp/marker /proc/sys/vm/overcommit_memory",
          )
        ).output,
      ).toBe("0\nkept\n1\n");
    },
    timeout,
  );
});
