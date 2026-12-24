import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { EmptyState } from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { StateIndicator } from "@/components/page/StateIndicator";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import {
  GMAIL_READ_SCOPE,
  GMAIL_SEND_SCOPE,
  GMAIL_TOOLS,
  GOOGLE_IDENTITY_SCOPES,
  googleScope,
  shortGoogleScope,
} from "@/definitions/google/google";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";

function listSearchMatches(query: string, fields: string[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = fields.join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

type Item = { scope: string; description: string; granted: boolean };

function byApi(scopes: string[], granted: Set<string>) {
  const groups = new Map<string, Item[]>();
  for (const scope of scopes) {
    const entry = googleScope(scope);
    groups.set(entry.api, [
      ...(groups.get(entry.api) ?? []),
      { scope, description: entry.description, granted: granted.has(scope) },
    ]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function GroupTrigger({ api, children }: { api: string; children: ReactNode }) {
  return (
    <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-2 rounded-sm py-2 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ChevronRightIcon
        aria-hidden
        className="size-4 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90"
      />
      <span className="min-w-0 flex-1">{api}</span>
      {children}
    </CollapsibleTrigger>
  );
}

export function RequestedPermissions({ scopes }: { scopes: string[] }) {
  const count = scopes.length;
  if (count === 0)
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          This app requests only the account email. Add permissions in Settings
          &gt; Integrations &gt; OAuth apps.
        </Trans>
      </p>
    );
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Google will ask for these {count} permissions. You will be able to
          selectively grant these individually during authentication.
        </Trans>
      </p>
      <ul className="divide-y border-y">
        {byApi(scopes, new Set()).map(([api, items]) => (
          <li key={api}>
            <Collapsible defaultOpen>
              <GroupTrigger api={api}>
                <span className="text-muted-foreground tabular-nums">
                  {items.length}
                </span>
              </GroupTrigger>
              <CollapsibleContent>
                <ul className="grid gap-1.5 ps-6 pb-2 text-sm">
                  {items.map((item) => (
                    <li key={item.scope}>
                      <span className="block">{item.description}</span>
                      <span className="block font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">
                        {shortGoogleScope(item.scope)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </li>
        ))}
      </ul>
    </>
  );
}

function toolsFor(scope: string): string[] {
  return GMAIL_TOOLS.filter((tool) => tool.scope === scope).map(
    (tool) => tool.name,
  );
}

function PermissionBrowser({ account }: { account: OAuthAccountDto }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "missing">("all");
  const granted = new Set(account.grantedScopes);
  const scopes = [
    ...account.requestedScopes,
    ...account.grantedScopes.filter(
      (scope) => !account.requestedScopes.includes(scope),
    ),
  ].filter((scope) => !GOOGLE_IDENTITY_SCOPES.includes(scope));
  const missing = scopes.filter((scope) => !granted.has(scope)).length;
  const groups = byApi(scopes, granted)
    .map(
      ([api, items]) =>
        [
          api,
          items,
          items.filter(
            (item) =>
              (filter === "all" || !item.granted) &&
              listSearchMatches(query, [
                api,
                item.description,
                item.scope,
                ...toolsFor(item.scope),
              ]),
          ),
        ] as const,
    )
    .filter(([, , shown]) => shown.length > 0);
  return (
    <>
      <ListToolbar>
        <ListSearch
          label={t`Search permissions`}
          placeholder={t`Search permissions`}
          value={query}
          onChange={setQuery}
        />
        <SegmentedControl
          label={t`Permission state`}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: <Trans>All</Trans> },
            {
              value: "missing",
              label: (
                <Trans>
                  Not granted <span className="tabular-nums">{missing}</span>
                </Trans>
              ),
            },
          ]}
        />
      </ListToolbar>
      {groups.length === 0 ? (
        <EmptyState
          title={
            scopes.length === 0 ? (
              <Trans>This app requests only the account email</Trans>
            ) : query === "" ? (
              <Trans>Every permission is granted</Trans>
            ) : (
              <Trans>No permissions match</Trans>
            )
          }
        />
      ) : (
        <ul className="divide-y border-y">
          {groups.map(([api, items, shown]) => {
            const notGranted = items.filter((item) => !item.granted).length;
            return (
              <li key={`${api}:${filter}:${query === "" ? "" : "q"}`}>
                <Collapsible defaultOpen={notGranted > 0 || query !== ""}>
                  <GroupTrigger api={api}>
                    {notGranted > 0 ? (
                      <StateIndicator state="attention">
                        <Trans>{notGranted} not granted</Trans>
                      </StateIndicator>
                    ) : (
                      <GrantedCount count={items.length} />
                    )}
                  </GroupTrigger>
                  <CollapsibleContent>
                    <ul className="grid ps-6 pb-2 text-sm">
                      {shown.map((item) => {
                        const tools = toolsFor(item.scope);
                        const extra = !account.requestedScopes.includes(
                          item.scope,
                        );
                        return (
                          <li
                            key={item.scope}
                            className="flex items-start gap-3 py-1.5"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block">{item.description}</span>
                              <span className="block text-xs text-muted-foreground">
                                <span className="font-mono [overflow-wrap:anywhere]">
                                  {shortGoogleScope(item.scope)}
                                </span>
                                {tools.length > 0 ? (
                                  <> · {tools.join(", ")}</>
                                ) : null}
                                {extra ? (
                                  <>
                                    {" · "}
                                    <Trans>No longer requested</Trans>
                                  </>
                                ) : null}
                              </span>
                            </span>
                            {item.granted ? (
                              <span className="text-muted-foreground">
                                <Trans>Granted</Trans>
                              </span>
                            ) : (
                              <StateIndicator state="attention">
                                <Trans>Not granted</Trans>
                              </StateIndicator>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

type ToolRow = {
  name: string;
  product: string;
  needs: string[];
  note?: ReactNode;
  available: boolean;
};

function GrantedCount({ count }: { count: number }) {
  return (
    <span className="text-muted-foreground">
      <Trans>{count} granted</Trans>
    </span>
  );
}

const readScope = shortGoogleScope(GMAIL_READ_SCOPE);

function toolRows(account: OAuthAccountDto): ToolRow[] {
  const granted = new Set(account.grantedScopes);
  return [
    ...GMAIL_TOOLS.map((tool) => ({
      name: tool.name,
      product: "Gmail",
      needs: [tool.scope],
      ...(tool.scope === GMAIL_SEND_SCOPE
        ? {
            note: <Trans>Replies also need {readScope}</Trans>,
          }
        : {}),
      available: granted.has(tool.scope),
    })),
    {
      name: "oauth_command",
      product: "Any Google API",
      needs: [],
      note: <Trans>With command access</Trans>,
      available: true,
    },
  ];
}

function ToolBrowser({ account }: { account: OAuthAccountDto }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "blocked">("all");
  const rows = toolRows(account);
  const blocked = rows.filter((row) => !row.available).length;
  const shown = rows.filter(
    (row) =>
      (filter === "all" || !row.available) &&
      listSearchMatches(query, [
        row.name,
        row.product,
        ...row.needs.map(shortGoogleScope),
      ]),
  );
  return (
    <>
      <ListToolbar>
        <ListSearch
          label={t`Search tools`}
          placeholder={t`Search tools`}
          value={query}
          onChange={setQuery}
        />
        <SegmentedControl
          label={t`Tool state`}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: <Trans>All</Trans> },
            {
              value: "blocked",
              label: (
                <Trans>
                  Blocked <span className="tabular-nums">{blocked}</span>
                </Trans>
              ),
            },
          ]}
        />
      </ListToolbar>
      {shown.length === 0 ? (
        <EmptyState
          title={
            query === "" ? (
              <Trans>No tool is blocked</Trans>
            ) : (
              <Trans>No tools match</Trans>
            )
          }
        />
      ) : (
        <Table aria-label={t`Tools`}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Trans>Tool</Trans>
              </TableHead>
              <TableHead>
                <Trans>Needs</Trans>
              </TableHead>
              <TableHead>
                <Trans>State</Trans>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow key={row.name}>
                <TableCell>
                  <span className="block font-mono">{row.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {row.product}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="block font-mono text-xs">
                    {row.needs.length === 0 ? (
                      <Trans>Any granted scope</Trans>
                    ) : (
                      row.needs.map(shortGoogleScope).join(", ")
                    )}
                  </span>
                  {row.note === undefined ? null : (
                    <span className="block text-xs text-muted-foreground">
                      {row.note}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {row.available ? (
                    <span className="text-muted-foreground">
                      <Trans>Available</Trans>
                    </span>
                  ) : (
                    <StateIndicator state="attention">
                      <Trans>Blocked</Trans>
                    </StateIndicator>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}

export function GoogleAccess({ account }: { account: OAuthAccountDto }) {
  const granted = new Set(account.grantedScopes);
  const requested = account.requestedScopes.filter(
    (scope) => !GOOGLE_IDENTITY_SCOPES.includes(scope),
  );
  const grantedCount = requested.filter((scope) => granted.has(scope)).length;
  const rows = toolRows(account);
  const available = rows.filter((row) => row.available).length;
  const requestedCount = requested.length;
  const toolCount = rows.length;
  return (
    <Tabs defaultValue="permissions">
      <TabsList>
        <TabsTab value="permissions">
          <Trans>Permissions</Trans>{" "}
          <span className="text-muted-foreground tabular-nums">
            <Trans>
              {grantedCount} of {requestedCount}
            </Trans>
          </span>
        </TabsTab>
        <TabsTab value="tools">
          <Trans>Tools</Trans>{" "}
          <span className="text-muted-foreground tabular-nums">
            <Trans>
              {available} of {toolCount}
            </Trans>
          </span>
        </TabsTab>
      </TabsList>
      <TabsPanel value="permissions">
        <PermissionBrowser account={account} />
      </TabsPanel>
      <TabsPanel value="tools">
        <ToolBrowser account={account} />
      </TabsPanel>
    </Tabs>
  );
}
