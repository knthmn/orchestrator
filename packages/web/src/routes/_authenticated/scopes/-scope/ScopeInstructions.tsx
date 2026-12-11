import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import type { ScopeDto } from "@/definitions/scope.defn";

import { Section } from "./parts";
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
      id="scope-instructions"
      title={<Trans>Instructions</Trans>}
      link={
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onDialog({ kind: "instructions", scope });
          }}
        >
          <Trans>Edit instructions</Trans>
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <h4 className="text-xs font-medium text-muted-foreground uppercase">
            <Trans>This scope</Trans>
          </h4>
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
              <h4 className="text-xs font-medium text-muted-foreground uppercase">
                <Trans>
                  From{" "}
                  <Link
                    to="/scopes/$scope"
                    params={{ scope: item.slug }}
                    search={search}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {name}
                  </Link>
                </Trans>
              </h4>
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
