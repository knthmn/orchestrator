import { definePlugin } from "nitro";

export default definePlugin((nitroApp) => {
  setTimeout(() => {
    void Promise.resolve(
      nitroApp.fetch(new Request("http://localhost/api/rpc/ping")),
    ).catch(() => undefined);
  }, 0);
});
