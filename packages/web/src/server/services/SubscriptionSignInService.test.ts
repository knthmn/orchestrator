import type { OAuthAuth } from "@earendil-works/pi-ai";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type {
  ModelConnectionId,
  SubscriptionSignInEvent,
  SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import { modelConnectionTable } from "@/server/database/models.schema";
import { useTestDependencies } from "@/server/testUtils";

const fakeOAuth: OAuthAuth = {
  name: "Fake",
  async login(interaction) {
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
    return {
      type: "oauth",
      access: `sk-ant-oat01-${code}`,
      refresh: "refresh",
      expires: Date.now() + 3_600_000,
    };
  },
  refresh: (credential) => Promise.resolve(credential),
  toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
};

type Run = {
  next: () => Promise<SubscriptionSignInEvent | undefined>;
  flowId: string;
};

describe("SubscriptionSignInService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const service = () => getContainer().resolve("subscriptionSignIn");
  const credentials = () => getContainer().resolve("modelCredentials");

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

  async function untilCode(run: Run) {
    expect(await run.next()).toEqual({
      type: "authUrl",
      url: "https://example.test/auth",
    });
    expect(await run.next()).toEqual({ type: "codeRequested" });
  }

  async function signInNew(name: string, code: string) {
    const run = await start({ mode: "create", name });
    await untilCode(run);
    service().answer("user-1", run.flowId, code);
    expect(await run.next()).toEqual({ type: "progress" });
    const done = await run.next();
    if (done?.type !== "done") throw new Error(JSON.stringify(done));
    return done.id;
  }

  async function storedAccess(id: ModelConnectionId) {
    const credential = await credentials().read(id);
    return credential?.type === "oauth" ? credential.access : undefined;
  }

  beforeEach(async () => {
    await nukeAppState();
    await getContainer().resolve("modelProviders").reload();
    service().oauthFor = () => fakeOAuth;
  });

  it("creates a connection with the pasted code", async () => {
    const id = await signInNew("Work", "work");

    const { connections: list } = await getContainer()
      .resolve("modelProviders")
      .list();
    expect(list).toEqual([
      expect.objectContaining({ id, name: "Work", status: "signedIn" }),
    ]);
    expect(await storedAccess(id)).toBe("sk-ant-oat01-work");
    const models = await getContainer().resolve("modelProviders").models();
    expect(models.getProvider(id)?.name).toBe("Work");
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
      { mode: "create", name: "Work" },
      { signal: controller.signal },
    );
    await untilCode(run);

    controller.abort();

    expect(await run.next()).toMatchObject({
      type: "failed",
      reason: "cancelled",
    });
    expect(
      await getContainer()
        .resolve("database")
        .select()
        .from(modelConnectionTable),
    ).toEqual([]);
  });

  it("cancels the first sign-in when the same user starts another", async () => {
    const first = await start({ mode: "create", name: "A" });
    await untilCode(first);

    const second = await start({
      mode: "create",
      name: "B",
    });

    expect(await first.next()).toMatchObject({
      type: "failed",
      reason: "cancelled",
    });
    expect(service().answer("user-1", first.flowId, "a")).toBe(false);
    await untilCode(second);
    expect(service().answer("user-1", second.flowId, "b")).toBe(true);
  });

  it("does not let another user answer", async () => {
    const run = await start({ mode: "create", name: "A" });
    await untilCode(run);

    expect(service().answer("user-2", run.flowId, "a")).toBe(false);
    expect(service().answer("user-1", run.flowId, "a")).toBe(true);
  });

  it("refuses a name that is taken", async () => {
    await signInNew("Work", "work");

    const generator = service().run(
      "user-1",
      { mode: "create", name: "WORK" },
      undefined,
    );

    expect((await generator.next()).value).toMatchObject({
      type: "failed",
      reason: "duplicateName",
    });
  });

  it("replaces only the credential of the connection signed in again", async () => {
    const work = await signInNew("Work", "work");
    const home = await signInNew("Home", "home");

    const run = await start({ mode: "replace", id: work });
    await untilCode(run);
    service().answer("user-1", run.flowId, "work2");
    await run.next();

    expect(await run.next()).toEqual({ type: "done", id: work });
    expect(await storedAccess(work)).toBe("sk-ant-oat01-work2");
    expect(await storedAccess(home)).toBe("sk-ant-oat01-home");
  });

  it("keeps the old credential when signing in again fails", async () => {
    const work = await signInNew("Work", "work");

    const run = await start({ mode: "replace", id: work });
    await untilCode(run);
    service().answer("user-1", run.flowId, "bad");

    expect(await run.next()).toEqual({
      type: "failed",
      reason: "failed",
      detail: "invalid_grant",
    });
    expect(await storedAccess(work)).toBe("sk-ant-oat01-work");
  });

  it("renames a subscription and keeps its id", async () => {
    const work = await signInNew("Work", "work");

    const result = await getContainer()
      .resolve("modelProviders")
      .rename({ id: work, name: "Office" });

    expect(result._unsafeUnwrap().connections).toEqual([
      expect.objectContaining({ id: work, name: "Office" }),
    ]);
    const models = await getContainer().resolve("modelProviders").models();
    expect(models.getProvider(work)?.name).toBe("Office");
  });
});
