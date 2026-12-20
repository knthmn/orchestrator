import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";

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
  type ModelSupplier,
  ModelConnectionKind,
} from "@/definitions/modelConnection.defn";
import { useIsMobile } from "@/hooks/useIsMobile";

import { kindLabel, variantLabel } from "./connectionLabels";
import { ProviderIcon } from "./ProviderIcon";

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
  | {
      type: "supplier";
      supplier: ModelSupplier;
      brand: string;
      kinds: ModelConnectionKind[];
    };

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
        supplier,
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
  const isMobile = useIsMobile();
  const [activeSupplier, setActiveSupplier] = useState<string | null>(null);
  const menuProps = {
    onAdd,
    isMobile,
    activeSupplier,
    onActiveSupplierChange: setActiveSupplier,
  };
  return (
    <DropdownMenu
      highlightItemOnHover={!isMobile}
      onOpenChange={(open) => {
        if (!open) setActiveSupplier(null);
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            className="h-auto min-h-8 max-w-full whitespace-normal"
            ref={triggerRef}
          />
        }
      >
        <Trans>Add connection</Trans>
        <ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-auto max-md:max-w-[56vw] max-md:[overflow-wrap:anywhere]"
      >
        <MenuSection label={<Trans>Subscriptions</Trans>}>
          <MenuEntries group="subscriptions" {...menuProps} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>Coding plans</Trans>}>
          <MenuEntries group="codingPlans" {...menuProps} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>API keys</Trans>}>
          <MenuEntries group="apiKeys" {...menuProps} />
        </MenuSection>
        <DropdownMenuSeparator />
        <MenuSection label={<Trans>Custom server</Trans>}>
          <MenuEntries group="custom" {...menuProps} />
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
  isMobile,
  activeSupplier,
  onActiveSupplierChange,
}: {
  group: MenuGroup;
  onAdd: (kind: ModelConnectionKind) => void;
  isMobile: boolean;
  activeSupplier: string | null;
  onActiveSupplierChange: (supplier: string | null) => void;
}) {
  const { i18n } = useLingui();
  return entriesOf(group).map((entry) => {
    if (entry.type === "kind") {
      return (
        <DropdownMenuItem
          key={entry.kind}
          onClick={() => {
            onAdd(entry.kind);
          }}
        >
          <ProviderIcon
            supplier={MODEL_CONNECTION_KINDS[entry.kind].supplier}
          />
          {kindLabel(i18n, entry.kind)}
        </DropdownMenuItem>
      );
    }
    const supplierKey = `${group}:${entry.brand}`;
    return (
      <DropdownMenuSub
        key={entry.brand}
        open={isMobile ? activeSupplier === supplierKey : undefined}
        onOpenChange={(open, details) => {
          if (!isMobile) return;
          if (!open && details.reason === "sibling-open") {
            details.cancel();
            return;
          }
          onActiveSupplierChange(open ? supplierKey : null);
        }}
      >
        <DropdownMenuSubTrigger openOnHover={!isMobile}>
          <ProviderIcon supplier={entry.supplier} />
          {entry.brand}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-md:max-w-[35vw] max-md:[overflow-wrap:anywhere]">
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
    );
  });
}
