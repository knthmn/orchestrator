import { writeFile } from "node:fs/promises";

type Api = { name: string; title?: string; discoveryRestUrl: string };
type Entry = { scope: string; api: string; description: string };

const BASE = "https://www.googleapis.com/auth/";
const IDENTITY = new Set([
  "openid",
  "email",
  "profile",
  `${BASE}userinfo.email`,
  `${BASE}userinfo.profile`,
]);
const OUTPUT = new URL("../../definitions/google/scopes.json", import.meta.url);

function ownerScore(api: Api, scope: string, count: number): number {
  const name = api.name.toLowerCase();
  const path = scope.startsWith(BASE)
    ? scope.slice(BASE.length)
    : URL.canParse(scope)
      ? new URL(scope).hostname
      : scope;
  const own = path.split(/[._/]/)[0]?.toLowerCase() ?? "";
  return (
    (name === own
      ? 0
      : name.startsWith(own) || name.endsWith(own)
        ? 500
        : 1000) + count
  );
}

const directory = (await (
  await fetch("https://www.googleapis.com/discovery/v1/apis?preferred=true")
).json()) as { items: Api[] };
const owners = new Map<string, Entry & { score: number }>();
for (let index = 0; index < directory.items.length; index += 8)
  await Promise.all(
    directory.items.slice(index, index + 8).map(async (api) => {
      const response = await fetch(api.discoveryRestUrl);
      if (!response.ok) return;
      const document = (await response.json().catch(() => undefined)) as
        | {
            auth?: {
              oauth2?: { scopes?: Record<string, { description: string }> };
            };
          }
        | undefined;
      const scopes = Object.entries(document?.auth?.oauth2?.scopes ?? {});
      for (const [scope, { description }] of scopes) {
        if (IDENTITY.has(scope)) continue;
        const score = ownerScore(api, scope, scopes.length);
        const current = owners.get(scope);
        if (current === undefined || score < current.score)
          owners.set(scope, {
            scope,
            api: (api.title ?? api.name).replace(/ API$/, ""),
            description: description.replace(/\.$/, ""),
            score,
          });
      }
    }),
  );
const entries = [...owners.values()]
  .map(({ scope, api, description }) => ({ scope, api, description }))
  .sort((a, b) => a.api.localeCompare(b.api) || a.scope.localeCompare(b.scope));
await writeFile(
  OUTPUT,
  `[\n${entries.map((entry) => JSON.stringify(entry)).join(",\n")}\n]\n`,
);
