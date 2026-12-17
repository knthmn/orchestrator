import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import type { ScopeDto } from "@/definitions/scope.defn";

import type { ScopeDialogState } from "./ScopesPage";
import type { ScopesSearchParams } from "./scopesSearch";

export function TextSection({
  id,
  title,
  edit,
  text,
  empty,
  note,
  onEdit,
}: {
  id: string;
  title: ReactNode;
  edit: ReactNode;
  text: string;
  empty: ReactNode;
  note?: ReactNode;
  onEdit: () => void;
}) {
  return (
    <div id={id} className="scroll-mt-4">
      <Section
        title={title}
        action={
          <Button variant="ghost" size="sm" onClick={onEdit}>
            {edit}
          </Button>
        }
      >
        <div className="space-y-3 border-t pt-3 text-sm">
          {text === "" ? (
            <p className="text-muted-foreground">{empty}</p>
          ) : (
            <p className="break-words whitespace-pre-wrap">{text}</p>
          )}
          {note === undefined ? null : (
            <p className="text-xs text-muted-foreground">{note}</p>
          )}
        </div>
      </Section>
    </div>
  );
}

export function ScopeInstructions({
  scope,
  search,
  onDialog,
}: {
  scope: ScopeDto;
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
}) {
  return (
    <TextSection
      id="scope-instructions"
      title={<Trans>Instructions</Trans>}
      edit={<Trans>Edit instructions</Trans>}
      text={scope.instructions}
      empty={<Trans>No instructions.</Trans>}
      note={
        <Trans>
          Agents also get the{" "}
          <Link
            to="/scopes"
            search={{ ...search, historyPage: undefined, org: true }}
            className="underline underline-offset-4 hover:text-foreground"
          >
            organization instructions
          </Link>
          , before these.
        </Trans>
      }
      onEdit={() => {
        onDialog({ kind: "instructions", scope });
      }}
    />
  );
}

export function TrustPolicy({
  scope,
  onDialog,
}: {
  scope: ScopeDto;
  onDialog: (dialog: ScopeDialogState) => void;
}) {
  return (
    <TextSection
      id="scope-trust"
      title={<Trans>Trust policy</Trans>}
      edit={<Trans>Edit trust policy</Trans>}
      text={scope.trustPolicy}
      empty={<Trans>No trust policy.</Trans>}
      note={
        <Trans>
          Whose requests agents of this scope follow and what they share. It
          grants no access.
        </Trans>
      }
      onEdit={() => {
        onDialog({ kind: "trust", scope });
      }}
    />
  );
}
