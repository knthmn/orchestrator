import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  LoginOptions,
  OAuthAuth,
  OAuthCredential,
  ProviderAuthInteraction,
} from "@earendil-works/pi-ai";
import type { QuotaSnapshot } from "pi-quota";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  type ModelConnectionId,
  type OAuthConnectionKind,
  SIGN_IN_TIMEOUT_MS,
  type SubscriptionSignInEvent,
  type SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import {
  modelConnectionTable,
  modelCatalogTable,
  modelQuotaTable,
} from "@/server/database/models.schema";
import { catalogKey } from "@/server/models/catalogSnapshot";
import { recordQuota } from "@/server/models/quotaHistory";
import { useTestDependencies } from "@/server/testUtils";

function oauth(
  login: (
    interaction: ProviderAuthInteraction,
    options?: LoginOptions,
  ) => Promise<OAuthCredential>,
): OAuthAuth {
  return {
    name: "Fake",
    login,
    refresh: (credential) => Promise.resolve(credential),
    toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
  };
}

function token(access: string): OAuthCredential {
  return {
    type: "oauth",
    access,
    refresh: "refresh",
    expires: Date.now() + 3_600_000,
  };
}

const anthropicOAuth = oauth(async (interaction) => {
  const method = await interaction.prompt({
    type: "select",
    message: "Method",
    options: [
      { id: "browser", label: "Browser" },
      { id: "copy_code", label: "Copy code" },
    ],
  });
  if (method !== "copy_code") throw new Error(`unexpected ${method}`);
  interaction.notify({ type: "auth_url", url: "https://example.test/auth" });
  const code = await interaction.prompt({
    type: "manual_code",
    message: "Code",
  });
  if (code === "bad") throw new Error("invalid_grant");
  interaction.notify({ type: "progress", message: "Exchanging" });
  return token(`sk-ant-oat01-${code}`);
});

type Run = {
  next: () => Promise<SubscriptionSignInEvent | undefined>;
  flowId: string;
};

describe("SubscriptionSignInService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const service = () => getContainer().resolve("subscriptionSignIn");
  const credentials = () => getContainer().resolve("modelCredentials");
  const providers = () => getContainer().resolve("modelProviders");
  let fakes: Partial<Record<OAuthConnectionKind, OAuthAuth>>;

  async function start(
    input: SubscriptionSignInInput,
    options: { user?: string; signal?: AbortSignal } = {},
  ): Promise<Run> {
    const generator = service().run(
      options.user ?? "user-1",
      input,
      options.signal,
    );
    const next = async (): Promise<SubscriptionSignInEvent | undefined> => {
      const result = await generator.next();
      return result.done === true ? undefined : result.value;
    };
    const started = await next();
    if (started?.type !== "started") {
      throw new Error(`not started: ${JSON.stringify(started)}`);
    }
    return { next, flowId: started.flowId };
  }

  async function nextPrompt(run: Run) {
    for (;;) {
      const event = await run.next();
      if (event === undefined || event.type === "prompt") return event;
      if (event.type === "done" || event.type === "failed") {
        throw new Error(JSON.stringify(event));
      }
    }
  }

  async function untilCode(run: Run): Promise<string> {
    expect(await run.next()).toEqual({
      type: "authUrl",
      url: "https://example.test/auth",
      instructions: null,
    });
    const prompt = await run.next();
    expect(prompt).toMatchObject({
      type: "prompt",
      promptType: "manualCode",
      message: "Code",
      placeholder: null,
      options: null,
      allowEmpty: false,
    });
    if (prompt?.type !== "prompt") throw new Error("no prompt");
    return prompt.promptId;
  }

  async function finish(run: Run) {
    for (;;) {
      const event = await run.next();
      if (event === undefined) throw new Error("ended");
      if (event.type === "done" || event.type === "failed") return event;
    }
  }

  async function signInNew(
    name: string,
    code: string,
    capacityWeight?: number,
  ) {
    const run = await start({
      mode: "create",
      kind: "anthropic",
      name,
      ...(capacityWeight === undefined ? {} : { capacityWeight }),
    });
    const promptId = await untilCode(run);
    expect(service().answer("user-1", run.flowId, promptId, code)).toBe(
      "accepted",
    );
    expect(await run.next()).toEqual({ type: "promptClosed", promptId });
    expect(await run.next()).toEqual({
      type: "progress",
      message: "Exchanging",
    });
    const done = await run.next();
    if (done?.type !== "done") throw new Error(JSON.stringify(done));
    return done.id;
  }

  async function storedAccess(id: ModelConnectionId) {
    const credential = await credentials().read(id);
    return credential?.type === "oauth" ? credential.access : undefined;
  }

  async function rows() {
    return getContainer()
      .resolve("database")
      .select()
      .from(modelConnectionTable);
  }

  beforeEach(async () => {
    await nukeAppState();
    await providers().reload();
    fakes = { anthropic: anthropicOAuth };
    service().oauthFor = (kind) => {
      const fake = fakes[kind];
      if (fake === undefined) throw new Error(`no fake for ${kind}`);
      return fake;
    };
  });

  it("creates a connection with the pasted code", async () => {
    const id = await signInNew("Work", "work");

    const { connections: list } = await providers().list();
    expect(list).toEqual([
      expect.objectContaining({
        id,
        kind: "anthropic",
        name: "Work",
        capacityWeight: 1,
        status: "signedIn",
        credential: "oauth",
      }),
    ]);
    expect(await storedAccess(id)).toBe("sk-ant-oat01-work");
    const models = await providers().models();
    expect(models.getProvider(id)?.name).toBe("Work");
  });

  it("persists decimal capacity through sign-in and preserves it on replacement", async () => {
    const id = await signInNew("Weighted", "first", 2.5);
    expect((await rows()).find((row) => row.id === id)?.capacityWeight).toBe(
      2.5,
    );
    const run = await start({ mode: "replace", id });
    const promptId = await untilCode(run);
    service().answer("user-1", run.flowId, promptId, "second");
    expect(await finish(run)).toEqual({ type: "done", id });
    expect((await rows()).find((row) => row.id === id)?.capacityWeight).toBe(
      2.5,
    );
  });

  it("connects several accounts", async () => {
    const work = await signInNew("Work", "work");
    const home = await signInNew("Home", "home");

    expect(await storedAccess(work)).toBe("sk-ant-oat01-work");
    expect(await storedAccess(home)).toBe("sk-ant-oat01-home");
  });

  it("stores nothing when the sign-in is cancelled", async () => {
    const controller = new AbortController();
    const run = await start(
      { mode: "create", kind: "anthropic", name: "Work" },
      { signal: controller.signal },
    );
    await untilCode(run);

    controller.abort();

    expect(await finish(run)).toMatchObject({
      type: "failed",
      reason: "cancelled",
    });
    expect(await rows()).toEqual([]);
  });

  it("expires a pending sign-in without storing credentials", async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    try {
      const run = await start({
        mode: "create",
        kind: "anthropic",
        name: "Expired",
      });
      const promptId = await untilCode(run);
      expect(timeout).toHaveBeenCalledWith(SIGN_IN_TIMEOUT_MS);
      controller.abort(new DOMException("Sign-in timed out", "TimeoutError"));
      expect(await finish(run)).toMatchObject({
        type: "failed",
        reason: "cancelled",
      });
      expect(service().answer("user-1", run.flowId, promptId, "late")).toBe(
        "notWaiting",
      );
      expect(await rows()).toEqual([]);
      expect(await credentials().list()).toEqual([]);
    } finally {
      timeout.mockRestore();
    }
  });

  it("cancels the first sign-in when the same user starts another", async () => {
    const first = await start({ mode: "create", kind: "anthropic", name: "A" });
    const firstPrompt = await untilCode(first);

    const second = await start({
      mode: "create",
      kind: "anthropic",
      name: "B",
    });

    expect(await finish(first)).toMatchObject({
      type: "failed",
      reason: "cancelled",
    });
    expect(service().answer("user-1", first.flowId, firstPrompt, "a")).toBe(
      "notWaiting",
    );
    const secondPrompt = await untilCode(second);
    expect(service().answer("user-1", second.flowId, secondPrompt, "b")).toBe(
      "accepted",
    );
    expect(service().answer("user-1", second.flowId, secondPrompt, "b")).toBe(
      "notWaiting",
    );
  });

  it("does not let another user answer", async () => {
    const run = await start({ mode: "create", kind: "anthropic", name: "A" });
    const promptId = await untilCode(run);

    expect(service().answer("user-2", run.flowId, promptId, "a")).toBe(
      "notWaiting",
    );
    expect(service().answer("user-1", run.flowId, "other", "a")).toBe(
      "notWaiting",
    );
    expect(service().answer("user-1", run.flowId, promptId, "")).toBe(
      "invalid",
    );
    expect(service().answer("user-1", run.flowId, promptId, "a")).toBe(
      "accepted",
    );
  });

  it("refuses a name that is taken", async () => {
    await signInNew("Work", "work");

    const generator = service().run(
      "user-1",
      { mode: "create", kind: "openai", name: "WORK" },
      undefined,
    );

    expect((await generator.next()).value).toMatchObject({
      type: "failed",
      reason: "duplicateName",
    });
  });

  it("hides quota of the replaced Claude account and resets only its catalog", async () => {
    const work = await signInNew("Work", "work");
    const home = await signInNew("Home", "home");
    const { database, metrics, monitoring } = getContainer().cradle;
    const observedAt = Date.now() - 60_000;
    const current = async (connectionId: ModelConnectionId) =>
      (await monitoring.plans()).plans
        .find((plan) => plan.connectionId === connectionId)
        ?.windows.find((window) => window.id === "5h")?.current ?? null;
    const catalog = async (id: ModelConnectionId) =>
      (await providers().list()).connections.find((item) => item.id === id)
        ?.catalog;
    for (const id of [work, home]) {
      const snapshot: QuotaSnapshot = {
        account: id,
        provider: id,
        source: "headers",
        observedAt,
        windows: [
          {
            id: "5h",
            kind: "rolling",
            source: "headers",
            observedAt,
            used: 0.25,
            resetsAt: observedAt + 3 * 3_600_000,
          },
        ],
      };
      await database
        .insert(modelQuotaTable)
        .values({ connectionId: id, entry: { snapshot } });
      recordQuota(metrics, id, id, snapshot);
      await database.insert(modelCatalogTable).values({
        key: catalogKey({ id, kind: "anthropic", name: id }),
        connectionId: id,
        snapshot: {
          checkedAt: new Date(observedAt).toISOString(),
          version: "1.0.0",
          etag: null,
          models: [],
          routes: {},
          incomplete: [`synthetic-${id}`],
          retained: {},
        },
      });
    }
    await providers().reload();
    for (const id of [work, home]) {
      expect(await current(id)).toMatchObject({ at: observedAt, used: 0.25 });
      expect(await catalog(id)).toMatchObject({
        incomplete: [`synthetic-${id}`],
      });
    }
    const run = await start({ mode: "replace", id: work });
    const promptId = await untilCode(run);
    service().answer("user-1", run.flowId, promptId, "work2");
    expect(await finish(run)).toEqual({ type: "done", id: work });
    expect(await storedAccess(work)).toBe("sk-ant-oat01-work2");
    expect(await storedAccess(home)).toBe("sk-ant-oat01-home");
    expect(await current(work)).toBeNull();
    const quotaRows = await database.select().from(modelQuotaTable);
    expect(
      quotaRows.find((row) => row.connectionId === work)?.entry.generation,
    ).toEqual(expect.any(String));
    expect(await current(home)).toMatchObject({
      at: observedAt,
      used: 0.25,
    });
    expect(await catalog(work)).toMatchObject({
      checkedAt: null,
      incomplete: [],
    });
    expect(await catalog(home)).toMatchObject({
      checkedAt: new Date(observedAt).toISOString(),
      incomplete: [`synthetic-${home}`],
    });
  });

  it("keeps the old credential when signing in again fails", async () => {
    const work = await signInNew("Work", "work");

    const run = await start({ mode: "replace", id: work });
    const promptId = await untilCode(run);
    service().answer("user-1", run.flowId, promptId, "bad");

    expect(await finish(run)).toEqual({
      type: "failed",
      reason: "failed",
      detail: "invalid_grant",
    });
    expect(await storedAccess(work)).toBe("sk-ant-oat01-work");
  });

  it("does not restore a connection removed while its sign-in finished", async () => {
    const work = await signInNew("Work", "work");
    const run = await start({ mode: "replace", id: work });
    const promptId = await untilCode(run);

    (await providers().remove(work))._unsafeUnwrap();
    service().answer("user-1", run.flowId, promptId, "late");

    expect(await finish(run)).toMatchObject({
      type: "failed",
      reason: "notFound",
    });
    expect(await rows()).toEqual([]);
    expect(await credentials().read(work)).toBeUndefined();
  });

  describe("while the credential is stored", () => {
    let entered: Promise<void>;
    let release: () => void;

    beforeEach(() => {
      const store = credentials();
      const put = store.put.bind(store);
      let enter = () => {};
      entered = new Promise((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.spyOn(store, "put").mockImplementation(async (...args) => {
        enter();
        await gate;
        await put(...args);
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("rolls back a new connection when the sign-in is cancelled", async () => {
      const controller = new AbortController();
      const run = await start(
        { mode: "create", kind: "anthropic", name: "Work" },
        { signal: controller.signal },
      );
      const promptId = await untilCode(run);
      service().answer("user-1", run.flowId, promptId, "work");
      await entered;

      controller.abort();
      release();

      expect(await finish(run)).toMatchObject({ reason: "cancelled" });
      expect(await rows()).toEqual([]);
    });

    it("keeps the newer credential when an older sign-in is superseded", async () => {
      vi.restoreAllMocks();
      const work = await signInNew("Work", "work");
      const store = credentials();
      const put = store.put.bind(store);
      let enter = () => {};
      entered = new Promise((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.spyOn(store, "put").mockImplementationOnce(async (...args) => {
        enter();
        await gate;
        await put(...args);
      });

      const older = await start({ mode: "replace", id: work });
      const olderPrompt = await untilCode(older);
      service().answer("user-1", older.flowId, olderPrompt, "older");
      await entered;

      const newer = await start({ mode: "replace", id: work });
      release();
      expect(await finish(older)).toMatchObject({ reason: "cancelled" });
      expect(await storedAccess(work)).toBe("sk-ant-oat01-work");

      const newerPrompt = await untilCode(newer);
      service().answer("user-1", newer.flowId, newerPrompt, "newer");
      expect(await finish(newer)).toEqual({ type: "done", id: work });
      expect(await storedAccess(work)).toBe("sk-ant-oat01-newer");
    });
  });

  it("refuses to sign in again to an API-key connection", async () => {
    const saved = await providers().saveProviderKey({
      kind: "google",
      name: "Gemini",
      key: "gemini-key",
    });
    const [connection] = saved._unsafeUnwrap().connections;
    if (connection === undefined) throw new Error("not saved");

    const generator = service().run(
      "user-1",
      { mode: "replace", id: connection.id },
      undefined,
    );

    expect((await generator.next()).value).toEqual({
      type: "failed",
      reason: "notFound",
      detail: null,
    });
  });

  it("renames a subscription and keeps its id", async () => {
    const work = await signInNew("Work", "work");

    const result = await providers().rename({ id: work, name: "Office" });

    expect(result._unsafeUnwrap().connections).toEqual([
      expect.objectContaining({ id: work, name: "Office" }),
    ]);
    const models = await providers().models();
    expect(models.getProvider(work)?.name).toBe("Office");
  });

  describe("GitHub Copilot", () => {
    beforeEach(() => {
      fakes["github-copilot"] = oauth(async (interaction) => {
        const domain = await interaction.prompt({
          type: "text",
          message: "GitHub Enterprise URL/domain (blank for github.com)",
          placeholder: "company.ghe.com",
        });
        interaction.notify({
          type: "device_code",
          userCode: "ABCD-1234",
          verificationUri: `https://${domain || "github.com"}/login/device`,
          intervalSeconds: 5,
          expiresInSeconds: 900,
        });
        interaction.notify({ type: "progress", message: "Enabling models..." });
        return {
          ...token("copilot-access"),
          availableModelIds: ["gpt-5.4-nano"],
        };
      });
    });

    it("accepts a blank domain and forwards the device code", async () => {
      const run = await start({
        mode: "create",
        kind: "github-copilot",
        name: "Copilot",
      });
      const prompt = await run.next();
      expect(prompt).toMatchObject({
        type: "prompt",
        promptType: "text",
        placeholder: "company.ghe.com",
        options: null,
        allowEmpty: true,
      });
      if (prompt?.type !== "prompt") throw new Error("no prompt");
      expect(service().answer("user-1", run.flowId, prompt.promptId, "")).toBe(
        "accepted",
      );
      expect(await run.next()).toEqual({
        type: "promptClosed",
        promptId: prompt.promptId,
      });
      expect(await run.next()).toEqual({
        type: "deviceCode",
        userCode: "ABCD-1234",
        verificationUri: "https://github.com/login/device",
        expiresInSeconds: 900,
      });
      expect(await run.next()).toEqual({
        type: "progress",
        message: "Enabling models...",
      });
      const done = await run.next();
      if (done?.type !== "done") throw new Error(JSON.stringify(done));

      const { connections } = await providers().list();
      expect(connections).toEqual([
        expect.objectContaining({
          id: done.id,
          kind: "github-copilot",
          status: "signedIn",
          models: [expect.objectContaining({ id: "gpt-5.4-nano" })],
        }),
      ]);
    });
  });

  it("forwards the Kimi device code and stores the token", async () => {
    fakes["kimi-coding"] = oauth((interaction) => {
      interaction.notify({
        type: "device_code",
        userCode: "KIMI-0001",
        verificationUri: "https://www.kimi.com/code/authorize?user_code=K",
        expiresInSeconds: 600,
      });
      return Promise.resolve(token("kimi-access"));
    });

    const run = await start({
      mode: "create",
      kind: "kimi-coding",
      name: "Kimi",
    });

    expect(await run.next()).toEqual({
      type: "deviceCode",
      userCode: "KIMI-0001",
      verificationUri: "https://www.kimi.com/code/authorize?user_code=K",
      expiresInSeconds: 600,
    });
    const done = await run.next();
    if (done?.type !== "done") throw new Error(JSON.stringify(done));
    expect(await storedAccess(done.id)).toBe("kimi-access");
  });

  it("relays select prompts of other suppliers and checks the option", async () => {
    fakes["kimi-coding"] = oauth(async (interaction) => {
      const choice = await interaction.prompt({
        type: "select",
        message: "Region",
        options: [
          { id: "global", label: "Global", description: "Default" },
          { id: "cn", label: "China" },
        ],
      });
      return token(`kimi-${choice}`);
    });

    const run = await start({
      mode: "create",
      kind: "kimi-coding",
      name: "Kimi",
    });
    const prompt = await nextPrompt(run);
    expect(prompt).toMatchObject({
      promptType: "select",
      placeholder: null,
      allowEmpty: false,
      options: [
        { id: "global", label: "Global", description: "Default" },
        { id: "cn", label: "China", description: null },
      ],
    });
    if (prompt?.type !== "prompt") throw new Error("no prompt");
    expect(
      service().answer("user-1", run.flowId, prompt.promptId, "mars"),
    ).toBe("invalid");
    expect(service().answer("user-1", run.flowId, prompt.promptId, "cn")).toBe(
      "accepted",
    );
    const done = await finish(run);
    if (done.type !== "done") throw new Error(JSON.stringify(done));
    expect(await storedAccess(done.id)).toBe("kimi-cn");
  });

  it("hides error text from failures of new suppliers", async () => {
    fakes["kimi-coding"] = oauth(() =>
      Promise.reject(new Error("token refused: opaque-secret-0123")),
    );

    const run = await start({
      mode: "create",
      kind: "kimi-coding",
      name: "Kimi",
    });

    expect(await finish(run)).toEqual({
      type: "failed",
      reason: "failed",
      detail: null,
    });
  });

  describe("OpenAI Codex", () => {
    it("accepts the Codex redirect without changing the ChatGPT flow", async () => {
      fakes["openai-codex"] = oauth(async (interaction, options) => {
        expect(options?.getDeviceId).toBeUndefined();
        const method = await interaction.prompt({
          type: "select",
          message: "Select OpenAI Codex login method:",
          options: [{ id: "browser", label: "Browser login" }],
        });
        expect(method).toBe("browser");
        const url = await interaction.prompt({
          type: "manual_code",
          message: "Paste the final redirect URL",
        });
        return token(`codex-${new URL(url).searchParams.get("code") ?? ""}`);
      });
      const run = await start({
        mode: "create",
        kind: "openai-codex",
        name: "Codex",
      });
      const method = await nextPrompt(run);
      if (method?.type !== "prompt") throw new Error("no method prompt");
      expect(
        service().answer("user-1", run.flowId, method.promptId, "browser"),
      ).toBe("accepted");
      const redirect = await nextPrompt(run);
      if (redirect?.type !== "prompt") throw new Error("no redirect prompt");
      for (const value of [
        "pasted",
        "https://example.com/auth/callback?code=c&state=s",
        "http://localhost:1455/auth/callback?code=c",
      ]) {
        expect(
          service().answer("user-1", run.flowId, redirect.promptId, value),
        ).toBe("invalid");
      }
      expect(
        service().answer(
          "user-1",
          run.flowId,
          redirect.promptId,
          "http://localhost:1455/auth/callback?code=pasted&state=s",
        ),
      ).toBe("accepted");
      const done = await finish(run);
      if (done.type !== "done") throw new Error(JSON.stringify(done));
      expect(await storedAccess(done.id)).toBe("codex-pasted");
      expect(
        (await providers().models()).getModels(done.id).map(({ api }) => api),
      ).toContain("openai-codex-responses");
    });
    it("reserves the callback port for Codex browser login but not device login", async () => {
      const releaseDevice = Promise.withResolvers<undefined>();
      const releaseBrowser = Promise.withResolvers<undefined>();
      fakes["openai-codex"] = oauth(async (interaction) => {
        const method = await interaction.prompt({
          type: "select",
          message: "Method",
          options: [
            { id: "browser", label: "Browser" },
            { id: "device", label: "Device" },
          ],
        });
        if (method === "device") {
          interaction.notify({
            type: "device_code",
            userCode: "123",
            verificationUri: "https://example.test/device",
          });
          await releaseDevice.promise;
        } else {
          interaction.notify({
            type: "auth_url",
            url: "https://example.test/browser",
          });
          await releaseBrowser.promise;
        }
        return token("codex");
      });
      fakes.openai = oauth(() => Promise.resolve(token("chatgpt")));
      const run = await start({
        mode: "create",
        kind: "openai-codex",
        name: "Device",
      });
      const device = await nextPrompt(run);
      if (device?.type !== "prompt") throw new Error("no method prompt");
      expect(
        service().answer("user-1", run.flowId, device.promptId, "device"),
      ).toBe("accepted");
      expect(await run.next()).toMatchObject({ type: "promptClosed" });
      expect(await run.next()).toMatchObject({ type: "deviceCode" });
      const chatgpt = await start(
        { mode: "create", kind: "openai", name: "ChatGPT" },
        { user: "user-2" },
      );
      expect(await finish(chatgpt)).toMatchObject({ type: "done" });
      releaseDevice.resolve(undefined);
      expect(await finish(run)).toMatchObject({ type: "done" });

      const second = await start({
        mode: "create",
        kind: "openai-codex",
        name: "Browser",
      });
      const browser = await nextPrompt(second);
      if (browser?.type !== "prompt") throw new Error("no method prompt");
      expect(
        service().answer("user-1", second.flowId, browser.promptId, "browser"),
      ).toBe("accepted");
      expect(await second.next()).toMatchObject({ type: "promptClosed" });
      expect(await second.next()).toMatchObject({ type: "authUrl" });
      const busy = await start(
        { mode: "create", kind: "openai", name: "ChatGPT again" },
        { user: "user-2" },
      );
      expect(await finish(busy)).toMatchObject({
        type: "failed",
        reason: "busy",
      });
      releaseBrowser.resolve(undefined);
      expect(await finish(second)).toMatchObject({ type: "done" });
    });
  });

  describe("ChatGPT", () => {
    let releases: (() => void)[];
    let deviceIds: (string | undefined)[];

    beforeEach(() => {
      releases = [];
      deviceIds = [];
      fakes.openai = oauth(async (interaction, options) => {
        deviceIds.push(options?.getDeviceId?.());
        interaction.notify({
          type: "auth_url",
          url: "https://auth.openai.test/authorize",
          instructions: "Paste the final redirect URL here.",
        });
        const callback = new Promise<string>((resolve) => {
          releases.push(() => {
            resolve("http://127.0.0.1:1455/auth/callback?code=loop");
          });
        });
        const manual = new AbortController();
        try {
          const url = await Promise.race([
            callback,
            interaction.prompt({
              type: "manual_code",
              message: "Paste the final redirect URL here:",
              placeholder: "http://127.0.0.1:1455/auth/callback",
              signal: AbortSignal.any([manual.signal, interaction.signal]),
            }),
          ]);
          const code = new URL(url).searchParams.get("code") ?? "none";
          return token(`chatgpt-${code}`);
        } finally {
          manual.abort();
        }
      });
    });

    it("accepts a pasted redirect URL and sends a stable installation UUID", async () => {
      const run = await start({
        mode: "create",
        kind: "openai",
        name: "ChatGPT",
      });
      expect(await run.next()).toEqual({
        type: "authUrl",
        url: "https://auth.openai.test/authorize",
        instructions: "Paste the final redirect URL here.",
      });
      const prompt = await run.next();
      expect(prompt).toMatchObject({
        promptType: "manualCode",
        placeholder: "http://127.0.0.1:1455/auth/callback",
      });
      if (prompt?.type !== "prompt") throw new Error("no prompt");
      for (const value of [
        "pasted",
        "https://example.com/auth/callback?code=c&state=s&client_id=id",
        "http://127.0.0.1:1455/auth/callback?code=c&state=s",
      ]) {
        expect(
          service().answer("user-1", run.flowId, prompt.promptId, value),
        ).toBe("invalid");
      }
      expect(
        service().answer(
          "user-1",
          run.flowId,
          prompt.promptId,
          "http://127.0.0.1:1455/auth/callback?code=pasted&state=s&client_id=id",
        ),
      ).toBe("accepted");
      const done = await finish(run);
      if (done.type !== "done") throw new Error(JSON.stringify(done));
      expect(await storedAccess(done.id)).toBe("chatgpt-pasted");

      const second = await start({
        mode: "replace",
        id: done.id,
      });
      await nextPrompt(second);
      releases.at(-1)?.();
      expect(await finish(second)).toEqual({ type: "done", id: done.id });

      const stored = await readFile(
        join(getContainer().resolve("dataDir"), "model-provider-device-id"),
        "utf8",
      );
      expect(deviceIds).toEqual([stored.trim(), stored.trim()]);
      expect(stored.trim()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it("closes the redirect prompt when the callback completes", async () => {
      const run = await start({
        mode: "create",
        kind: "openai",
        name: "ChatGPT",
      });
      const prompt = await nextPrompt(run);
      if (prompt?.type !== "prompt") throw new Error("no prompt");

      releases[0]?.();

      expect(await run.next()).toEqual({
        type: "promptClosed",
        promptId: prompt.promptId,
      });
      expect(await finish(run)).toMatchObject({ type: "done" });
      expect(service().answer("user-1", run.flowId, prompt.promptId, "x")).toBe(
        "notWaiting",
      );
    });

    it("lets only one user hold the callback port", async () => {
      const first = await start({ mode: "create", kind: "openai", name: "A" });
      await nextPrompt(first);

      const busy = await start(
        { mode: "create", kind: "openai", name: "B" },
        { user: "user-2" },
      );
      expect(await busy.next()).toEqual({
        type: "failed",
        reason: "busy",
        detail: null,
      });

      fakes["kimi-coding"] = oauth(() => Promise.resolve(token("kimi")));
      const other = await start(
        { mode: "create", kind: "kimi-coding", name: "K" },
        { user: "user-2" },
      );
      expect(await finish(other)).toMatchObject({ type: "done" });

      releases[0]?.();
      expect(await finish(first)).toMatchObject({ type: "done" });

      const controller = new AbortController();
      const after = await start(
        { mode: "create", kind: "openai", name: "C" },
        { user: "user-2", signal: controller.signal },
      );
      expect(await nextPrompt(after)).toMatchObject({ type: "prompt" });
      controller.abort();
      expect(await finish(after)).toMatchObject({ reason: "cancelled" });
    });

    it("hands the port to the newer sign-in of the same user only", async () => {
      const first = await start({ mode: "create", kind: "openai", name: "A" });
      await nextPrompt(first);
      const second = await start({ mode: "create", kind: "openai", name: "B" });
      expect(await finish(first)).toMatchObject({ reason: "cancelled" });
      await nextPrompt(second);

      const busy = await start(
        { mode: "create", kind: "openai", name: "C" },
        { user: "user-2" },
      );
      expect(await busy.next()).toMatchObject({ reason: "busy" });
      releases.at(-1)?.();
      expect(await finish(second)).toMatchObject({ type: "done" });
    });

    it("reports a port held by another process as busy", async () => {
      fakes.openai = oauth(() =>
        Promise.reject(
          new Error(
            "Port 1455 is in use, probably by an unfinished login in another pi session or by the Codex CLI. Cancel that login and try again.",
          ),
        ),
      );

      const run = await start({ mode: "create", kind: "openai", name: "A" });

      expect(await finish(run)).toEqual({
        type: "failed",
        reason: "busy",
        detail: null,
      });
    });
  });
});
