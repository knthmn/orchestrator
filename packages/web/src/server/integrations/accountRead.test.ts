import { expect, it } from "vite-plus/test";

import { connectionHosts } from "@/server/integrations/config";
import { githubKind } from "@/server/integrations/github";
import { gitlabKind } from "@/server/integrations/gitlab";
import { notionKind } from "@/server/integrations/notionKind";
import { planeKind } from "@/server/integrations/plane";
import { callAccount } from "@/server/triggers/handlerSandbox";

const workspace = [{ url: "https://plane.example.com", slug: "acme" }];

it.each([
  [
    githubKind,
    "https://api.github.com/user",
    { id: 3, login: "release-bot" },
    { id: "3", name: "release-bot" },
  ],
  [
    gitlabKind,
    "https://gitlab.com/api/v4/user",
    { id: 8, username: "billing-bot" },
    { id: "8", name: "billing-bot" },
  ],
  [
    notionKind,
    "https://api.notion.com/v1/users/me",
    { name: "Agents", bot: { workspace_name: "Example Workspace" } },
    "Example Workspace",
  ],
  [
    planeKind,
    "https://plane.example.com/api/v1/users/me/",
    { id: "1", display_name: "planner" },
    "planner",
  ],
])("reads the account of $name", async (kind, url, answer, account) => {
  const config: Record<string, Record<string, string>[]> =
    kind === planeKind ? { workspace } : { instance: [] };
  const urls: string[] = [];
  const read = (response: () => Response) =>
    callAccount(
      kind.accountSource ?? "",
      { credential: "token", config },
      {
        allowedHosts: connectionHosts(kind, config),
        fetch: (input) => {
          urls.push(input instanceof Request ? input.url : input.toString());
          return Promise.resolve(response());
        },
      },
    );
  expect(await read(() => Response.json(answer))).toMatchObject({
    type: "ok",
    value: { result: account },
  });
  expect(urls).toEqual([url]);
  expect(
    await read(() => Response.json({ message: "Denied" }, { status: 401 })),
  ).toMatchObject({ type: "error" });
});
