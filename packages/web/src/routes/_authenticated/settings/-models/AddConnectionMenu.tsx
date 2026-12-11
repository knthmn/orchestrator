import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  MODEL_CONNECTION_KINDS,
  MODEL_SUPPLIERS,
  ModelConnectionKind,
} from "@/definitions/modelConnection.defn";

import { kindLabel, variantLabel } from "./connectionLabels";

type MenuGroup = "subscriptions" | "codingPlans" | "apiKeys" | "custom";

const KIND_GROUPS = {
  anthropic: "subscriptions",
  openai: "subscriptions",
  "openai-codex": "subscriptions",
  "github-copilot": "subscriptions",
  "kimi-coding": "subscriptions",
  minimax: "codingPlans",
  "minimax-cn": "codingPlans",
  zai: "codingPlans",
  "zai-coding-cn": "codingPlans",
  "qwen-token-plan-individual": "codingPlans",
  "qwen-token-plan": "codingPlans",
  "qwen-token-plan-cn": "codingPlans",
  "opencode-go": "codingPlans",
  "xiaomi-token-plan-cn": "codingPlans",
  "xiaomi-token-plan-ams": "codingPlans",
  "xiaomi-token-plan-sgp": "codingPlans",
  "anthropic-api": "apiKeys",
  google: "apiKeys",
  endpoint: "custom",
} as const satisfies Record<ModelConnectionKind, MenuGroup>;

type MenuEntry =
  | { type: "kind"; kind: ModelConnectionKind }
  | { type: "supplier"; brand: string; kinds: ModelConnectionKind[] };

function entriesOf(group: MenuGroup): MenuEntry[] {
  const kinds = ModelConnectionKind.options.filter(
    (kind) => KIND_GROUPS[kind] === group,
  );
  const entries: MenuEntry[] = [];
  for (const kind of kinds) {
    const supplier = MODEL_CONNECTION_KINDS[kind].supplier;
    const siblings = kinds.filter(
      (other) => MODEL_CONNECTION_KINDS[other].supplier === supplier,
    );
    if (siblings.length === 1) {
      entries.push({ type: "kind", kind });
    } else if (siblings[0] === kind) {
      entries.push({
        type: "supplier",
        brand: MODEL_SUPPLIERS[supplier].brand,
        kinds: siblings,
      });
    }
  }
  return entries;
}

export function AddConnectionMenu({
  triggerRef,
  onAdd,
}: {
  triggerRef: Ref<HTMLButtonElement>;
  onAdd: (kind: ModelConnectionKind) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button ref={triggerRef} />}>
        <Trans>Add connection</Trans>
        <ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        <MenuSection label={<Trans>Subscriptions</Trans>}>
          <MenuEntries group="subscriptions" onAdd={onAdd} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>Coding plans</Trans>}>
          <MenuEntries group="codingPlans" onAdd={onAdd} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>API keys</Trans>}>
          <MenuEntries group="apiKeys" onAdd={onAdd} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>Custom server</Trans>}>
          <MenuEntries group="custom" onAdd={onAdd} />
        </MenuSection>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MenuSection({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      {children}
    </DropdownMenuGroup>
  );
}

function MenuEntries({
  group,
  onAdd,
}: {
  group: MenuGroup;
  onAdd: (kind: ModelConnectionKind) => void;
}) {
  const { i18n } = useLingui();
  return entriesOf(group).map((entry) =>
    entry.type === "kind" ? (
      <DropdownMenuItem
        key={entry.kind}
        onClick={() => {
          onAdd(entry.kind);
        }}
      >
        {kindLabel(i18n, entry.kind)}
      </DropdownMenuItem>
    ) : (
      <DropdownMenuSub key={entry.brand}>
        <DropdownMenuSubTrigger>{entry.brand}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {entry.kinds.map((kind) => (
            <DropdownMenuItem
              key={kind}
              onClick={() => {
                onAdd(kind);
              }}
            >
              {variantLabel(i18n, MODEL_CONNECTION_KINDS[kind].variant)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  );
}
