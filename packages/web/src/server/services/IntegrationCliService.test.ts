// @vitest-environment node
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { IntegrationCli } from "@/server/integrations/clis";
import { fakeElf, sha256, tarGz } from "@/server/integrations/cliTestFixtures";
import type { IntegrationKind } from "@/server/integrations/kinds";
import { TestLocalRunner } from "@/server/machines/testLocalRunner";

import { type CliFetch, IntegrationCliService } from "./IntegrationCliService";

function archiveCli(
  name: string,
  binaries: { x64: Buffer; arm64: Buffer },
  version = "1.0.0",
) {
  const archives = {
    x64: tarGz([{ name: `${name}-x64/${name}`, data: binaries.x64 }]),
    arm64: tarGz([{ name: `${name}-arm64/${name}`, data: binaries.arm64 }]),
  };
  const cli: IntegrationCli = {
    name,
    version,
    builds: {
      x64: {
        url: `https://downloads.example.test/${name}/${version}/x64.tar.gz`,
        sha256: sha256(archives.x64),
        member: `${name}-x64/${name}`,
      },
      arm64: {
        url: `https://downloads.example.test/${name}/${version}/arm64.tar.gz`,
        sha256: sha256(archives.arm64),
        member: `${name}-arm64/${name}`,
      },
    },
  };
  return { cli, archives };
}

function kindWith(cli: IntegrationCli): IntegrationKind {
  return {
    kind: `kind_${cli.name}`,
    name: cli.name,
    credential: { description: "" },
    allowedHosts: [],
    handlers: [],
    tools: [],
    cli,
  };
}

describe("IntegrationCliService", () => {
  let dataDir: string;
  let runner: TestLocalRunner;
  let served: Map<string, Buffer>;
  let requests: string[];

  const fetch: CliFetch = (url) => {
    requests.push(url);
    const body = served.get(url);
    return Promise.resolve(
      body === undefined
        ? new Response("missing", { status: 404 })
        : new Response(new Uint8Array(body)),
    );
  };

  function service(
    clis: IntegrationCli[],
    options: {
      arch?: "x64" | "arm64";
      now?: () => number;
      fetch?: CliFetch;
    } = {},
  ) {
    return new IntegrationCliService(
      {
        dataDir,
        runner,
        logger: pino({ level: "silent" }),
        integrationKinds: clis.map(kindWith),
      },
      { fetch, arch: options.arch ?? "x64", ...options },
    );
  }

  const mounted = (name: string) =>
    join(dataDir, "integrations", "mount", "bin", name);

  beforeEach(() => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), "integration-clis-")));
    runner = new TestLocalRunner(join(dataDir, "runner"));
    served = new Map();
    requests = [];
  });

  afterEach(() => {
    globalThis.integrationCliMounts = undefined;
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("mounts the folder read-only at /opt/integrations", () => {
    const clis = service([]);

    expect(runner.sharedMounts.get("/opt/integrations")).toEqual({
      hostPath: clis.mountDir,
      readOnly: true,
    });
  });

  it("stores and mounts the binary of the machine architecture once", async () => {
    const binaries = {
      x64: fakeElf("x64", { marker: "x64 tool" }),
      arm64: fakeElf("arm64", { marker: "arm64 tool" }),
    };
    const { cli, archives } = archiveCli("tool", binaries);
    served.set(cli.builds.arm64.url, archives.arm64);
    served.set(cli.builds.x64.url, archives.x64);
    const clis = service([cli], { arch: "arm64" });

    await clis.start();
    expect((await clis.ready("tool")).isOk()).toBe(true);

    expect(readFileSync(mounted("tool"))).toEqual(binaries.arm64);
    expect(statSync(mounted("tool")).mode & 0o777).toBe(0o755);
    expect(
      existsSync(
        join(
          dataDir,
          "integrations",
          "store",
          "arm64",
          cli.builds.arm64.sha256,
          "tool",
        ),
      ),
    ).toBe(true);
    expect(requests).toEqual([cli.builds.arm64.url]);

    const again = service([cli], { arch: "arm64" });
    await again.start();
    expect((await again.ready("tool")).isOk()).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it("does not wait for downloads to start and uses stored binaries without the network", async () => {
    const { cli, archives } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: CliFetch = async (url) => {
      requests.push(url);
      await gate;
      return new Response(new Uint8Array(archives.x64));
    };
    const clis = new IntegrationCliService(
      {
        dataDir,
        runner,
        logger: pino({ level: "silent" }),
        integrationKinds: [kindWith(cli)],
      },
      { fetch: slow, arch: "x64" },
    );

    await clis.start();
    expect(existsSync(mounted("tool"))).toBe(false);
    const ready = clis.ready("tool");
    release();
    expect((await ready).isOk()).toBe(true);
    expect(requests).toHaveLength(1);
    expect(existsSync(mounted("tool"))).toBe(true);
  });

  it("refuses a binary whose hash does not match and mounts nothing", async () => {
    const { cli } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    served.set(
      cli.builds.x64.url,
      tarGz([
        { name: "tool-x64/tool", data: fakeElf("x64", { marker: "tampered" }) },
      ]),
    );
    let now = 0;
    const clis = service([cli], { now: () => now });

    await clis.start();
    const result = await clis.ready("tool");

    expect(result._unsafeUnwrapErr()).toMatch(
      /^The tool 1\.0\.0 client is not available: the download has SHA-256 [0-9a-f]{64}, but the manifest pins [0-9a-f]{64}\. The server retries the download on a later call\.$/,
    );
    expect(existsSync(mounted("tool"))).toBe(false);
    expect(readdirSync(join(dataDir, "integrations", "store"))).toEqual([]);
    const calls = requests.length;
    expect((await clis.ready("tool")).isErr()).toBe(true);
    expect(requests).toHaveLength(calls);
    now = 61_000;
    expect((await clis.ready("tool")).isErr()).toBe(true);
    expect(requests).toHaveLength(calls + 1);
  });

  it("refuses a binary of another architecture or with a dynamic loader", async () => {
    const wrongArch = archiveCli("wrong", {
      x64: fakeElf("arm64"),
      arm64: fakeElf("arm64"),
    });
    const dynamic = archiveCli("dynamic", {
      x64: fakeElf("x64", { kind: "library" }),
      arm64: fakeElf("arm64"),
    });
    served.set(wrongArch.cli.builds.x64.url, wrongArch.archives.x64);
    served.set(dynamic.cli.builds.x64.url, dynamic.archives.x64);
    const clis = service([wrongArch.cli, dynamic.cli]);

    await clis.start();

    expect((await clis.ready("wrong"))._unsafeUnwrapErr()).toContain(
      "wrong is unusable: it is not built for x64",
    );
    expect((await clis.ready("dynamic"))._unsafeUnwrapErr()).toContain(
      "dynamic is unusable: it is not statically linked",
    );
    expect(existsSync(mounted("wrong"))).toBe(false);
    expect(existsSync(mounted("dynamic"))).toBe(false);
  });

  it("replaces the mounted set on a manifest change and deletes binaries no manifest names", async () => {
    const first = archiveCli("tool", {
      x64: fakeElf("x64", { marker: "v1" }),
      arm64: fakeElf("arm64", { marker: "v1" }),
    });
    const other = archiveCli("other", {
      x64: fakeElf("x64", { marker: "other" }),
      arm64: fakeElf("arm64", { marker: "other" }),
    });
    for (const item of [first, other]) {
      served.set(item.cli.builds.x64.url, item.archives.x64);
    }
    const before = service([first.cli, other.cli]);
    await before.start();
    await before.ready("tool");
    await before.ready("other");
    mkdirSync(join(dataDir, "integrations", "store", "riscv"), {
      recursive: true,
    });

    const second = archiveCli(
      "tool",
      {
        x64: fakeElf("x64", { marker: "v2" }),
        arm64: fakeElf("arm64", { marker: "v2" }),
      },
      "2.0.0",
    );
    served.set(second.cli.builds.x64.url, second.archives.x64);
    const after = service([second.cli]);
    await after.start();
    expect(existsSync(mounted("other"))).toBe(false);
    expect(existsSync(mounted("tool"))).toBe(false);
    expect((await after.ready("tool")).isOk()).toBe(true);

    expect(readFileSync(mounted("tool"))).toEqual(
      fakeElf("x64", { marker: "v2" }),
    );
    expect(readdirSync(join(dataDir, "integrations", "store"))).toEqual([
      "x64",
    ]);
    expect(readdirSync(join(dataDir, "integrations", "store", "x64"))).toEqual([
      second.cli.builds.x64.sha256,
    ]);
    globalThis.integrationCliMounts = undefined;
    await service([second.cli]).start();
    expect(
      readdirSync(join(dataDir, "integrations", "mount", "generations")),
    ).toHaveLength(1);
    expect(
      readdirSync(join(dataDir, "integrations", "mount")).toSorted(),
    ).toEqual(["bin", "generations"]);
  });

  it("does not trust a stored binary that changed after it was verified", async () => {
    const { cli, archives } = archiveCli("tool", {
      x64: fakeElf("x64", { marker: "good" }),
      arm64: fakeElf("arm64"),
    });
    served.set(cli.builds.x64.url, archives.x64);
    const first = service([cli]);
    await first.start();
    expect((await first.ready("tool")).isOk()).toBe(true);
    const stored = join(
      dataDir,
      "integrations",
      "store",
      "x64",
      cli.builds.x64.sha256,
      "tool",
    );
    rmSync(stored);
    writeFileSync(stored, fakeElf("x64", { marker: "evil" }));
    served.clear();

    globalThis.integrationCliMounts = undefined;
    const second = service([cli]);
    await second.start();

    expect(existsSync(mounted("tool"))).toBe(false);
    expect((await second.ready("tool")).isErr()).toBe(true);
    expect(existsSync(mounted("tool"))).toBe(false);
  });

  it.each([
    { body: null, reason: "the download is empty" },
    { body: "", reason: "the download has SHA-256" },
  ])(
    "distinguishes a missing body from an empty download: $reason",
    async ({ body, reason }) => {
      const { cli } = archiveCli("tool", {
        x64: fakeElf("x64"),
        arm64: fakeElf("arm64"),
      });
      const clis = service([cli], {
        fetch: () => Promise.resolve(new Response(body)),
      });
      await clis.start();
      expect((await clis.ready("tool"))._unsafeUnwrapErr()).toContain(reason);
    },
  );

  it("stops reading a download that exceeds the size limit", async () => {
    const { cli } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    let pulled = 0;
    const endless: CliFetch = () =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              pulled++;
              controller.enqueue(new Uint8Array(16 * 1024 * 1024));
            },
            cancel() {
              throw new Error("Cancellation failed");
            },
          }),
        ),
      );
    const clis = service([cli], { fetch: endless });
    await clis.start();

    expect((await clis.ready("tool"))._unsafeUnwrapErr()).toContain(
      "the download is too large",
    );
    expect(pulled).toBeLessThan(20);
  });

  it("keeps earlier sets mounted while another client is added", async () => {
    const one = archiveCli("one", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    const two = archiveCli("two", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    served.set(one.cli.builds.x64.url, one.archives.x64);
    served.set(two.cli.builds.x64.url, two.archives.x64);
    const clis = service([one.cli, two.cli]);
    await clis.start();
    await clis.ready("one");
    await clis.ready("two");

    const root = join(dataDir, "integrations", "mount", "generations");
    expect(readdirSync(root).length).toBeGreaterThanOrEqual(2);
    expect(readdirSync(mounted("")).toSorted()).toEqual(["one", "two"]);

    globalThis.integrationCliMounts = undefined;
    await service([one.cli, two.cli]).start();
    expect(readdirSync(root)).toHaveLength(1);
    expect(readdirSync(mounted("")).toSorted()).toEqual(["one", "two"]);
  });

  it("mounts nothing from an earlier run until stored clients are verified", async () => {
    const { cli, archives } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    served.set(cli.builds.x64.url, archives.x64);
    const first = service([cli]);
    await first.start();
    await first.ready("tool");

    globalThis.integrationCliMounts = undefined;
    const second = service([cli]);

    expect(readdirSync(join(dataDir, "integrations", "mount"))).toEqual([]);
    await second.start();
    expect(existsSync(mounted("tool"))).toBe(true);
  });

  it("restores the mode of a stored client and refetches when the member changes", async () => {
    const binary = fakeElf("x64", { marker: "first" });
    const other = fakeElf("x64", { marker: "second" });
    const archive = tarGz([
      { name: "a/tool", data: binary },
      { name: "b/tool", data: other },
    ]);
    const build = (member: string) => ({
      url: "https://downloads.example.test/tool/x64.tar.gz",
      sha256: sha256(archive),
      member,
    });
    const pin = (member: string): IntegrationCli => ({
      name: "tool",
      version: "1.0.0",
      builds: { x64: build(member), arm64: build(member) },
    });
    served.set(build("a/tool").url, archive);
    const first = service([pin("a/tool")]);
    await first.start();
    await first.ready("tool");
    const stored = join(
      dataDir,
      "integrations",
      "store",
      "x64",
      sha256(archive),
      "tool",
    );
    chmodSync(stored, 0o644);

    globalThis.integrationCliMounts = undefined;
    const second = service([pin("a/tool")]);
    await second.start();
    expect(statSync(mounted("tool")).mode & 0o777).toBe(0o755);
    expect(requests).toHaveLength(1);

    globalThis.integrationCliMounts = undefined;
    const third = service([pin("b/tool")]);
    await third.start();
    expect((await third.ready("tool")).isOk()).toBe(true);
    expect(requests).toHaveLength(2);
    expect(readFileSync(mounted("tool"))).toEqual(other);
  });

  it("reports a publication failure and publishes on retry without downloading again", async () => {
    const { cli, archives } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    let time = 0;
    const clis = service([cli], { now: () => time });
    await clis.start();
    expect((await clis.ready("tool")).isErr()).toBe(true);
    served.set(cli.builds.x64.url, archives.x64);
    const generations = join(dataDir, "integrations", "mount", "generations");
    rmSync(generations, { recursive: true, force: true });
    writeFileSync(generations, "");
    time += 61_000;

    const [failed, concurrent] = await Promise.all([
      clis.ready("tool"),
      clis.ready("tool"),
    ]);
    expect(failed.isErr()).toBe(true);
    expect(concurrent.isErr()).toBe(true);
    expect(existsSync(mounted("tool"))).toBe(false);
    const fetched = requests.length;

    rmSync(generations, { force: true });
    expect((await clis.ready("tool")).isErr()).toBe(true);
    time += 61_000;
    expect((await clis.ready("tool")).isOk()).toBe(true);
    expect(requests).toHaveLength(fetched);
    expect(existsSync(mounted("tool"))).toBe(true);
  });

  it("keeps the live set mounted when the server reloads in the same process", async () => {
    const { cli, archives } = archiveCli("tool", {
      x64: fakeElf("x64"),
      arm64: fakeElf("arm64"),
    });
    served.set(cli.builds.x64.url, archives.x64);
    const first = service([cli]);
    await first.start();
    await first.ready("tool");
    const live = realpathSync(mounted(""));

    const reloaded = service([cli]);

    expect(existsSync(join(live, "tool"))).toBe(true);
    await reloaded.start();
    expect(existsSync(join(live, "tool"))).toBe(true);
    expect(existsSync(mounted("tool"))).toBe(true);
  });

  it("removes stray files from the mount folder", async () => {
    const mountDir = join(dataDir, "integrations", "mount");
    mkdirSync(mountDir, { recursive: true });
    writeFileSync(join(mountDir, "stray"), "x");
    const clis = service([]);

    await clis.start();

    expect(readdirSync(mountDir).toSorted()).toEqual(["bin", "generations"]);
    expect(readdirSync(mounted(""))).toEqual([]);
  });

  it("names an unknown client", async () => {
    expect((await service([]).ready("missing"))._unsafeUnwrapErr()).toBe(
      "No integration declares missing.",
    );
  });
});
