import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import type { ScopeDto } from "@/definitions/scope.defn";

import { scopePath } from "./scopeDetails";
import type { ScopeDialogState } from "./ScopesPage";
import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeInstructions({
  scope,
  scopes,
  search,
  onDialog,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
}) {
  const inherited = scopePath(scopes, scope.id).filter(
    (item) => item.instructions !== "",
  );
  return (
    <Section
      title={<Trans>Instructions</Trans>}
      action={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onDialog({ kind: "instructions", scope });
          }}
        >
          <Trans>Edit instructions</Trans>
        </Button>
      }
    >
      <div className="space-y-4 border-t pt-3 text-sm">
        <div className="space-y-1">
          <h3 className="text-xs text-muted-foreground">
            <Trans>This scope</Trans>
          </h3>
          {scope.instructions === "" ? (
            <p className="text-muted-foreground">
              <Trans>No instructions.</Trans>
            </p>
          ) : (
            <p className="break-words whitespace-pre-wrap">
              {scope.instructions}
            </p>
          )}
        </div>
        {inherited.map((item) => {
          const name = item.name;
          return (
            <div key={item.id} className="space-y-1">
              <h3 className="text-xs text-muted-foreground">
                <Trans>
                  Inherited from{" "}
                  <Link
                    to="/scopes/$scope"
                    params={{ scope: item.slug }}
                    search={search}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {name}
                  </Link>
                </Trans>
              </h3>
              <p className="break-words whitespace-pre-wrap text-muted-foreground">
                {item.instructions}
              </p>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
