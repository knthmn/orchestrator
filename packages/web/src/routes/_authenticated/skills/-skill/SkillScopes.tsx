import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";

import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import { ErrorState } from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/field";
import { ScopePicker } from "@/components/ui/scope-picker";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillDto } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

import { useSkillMutationDone } from "./GlobalSkillDialogs";

const PAGE_SIZE = 10;

export function SkillScopes({
  skill,
  scopes,
  onPublish,
}: {
  skill: SkillDto;
  scopes: ScopeDto[] | undefined;
  onPublish: () => void;
}) {
  if (skill.publishedAt === null) {
    return (
      <div className="space-y-3">
        <p className="text-sm">
          <Trans>Publish this skill to enable it for other scopes.</Trans>
        </p>
        <Button onClick={onPublish}>
          <Trans>Publish</Trans>
        </Button>
      </div>
    );
  }
  return (
    <div className="w-full max-w-2xl min-w-0 space-y-3">
      <EnableForm skill={skill} scopes={scopes} />
      <EnabledScopes skill={skill} />
    </div>
  );
}

function EnableForm({
  skill,
  scopes,
}: {
  skill: SkillDto;
  scopes: ScopeDto[] | undefined;
}) {
  const { t } = useLingui();
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const ids = { select: useId(), error: useId() };
  const enable = useMutation(
    orpc.skills.enable.mutationOptions({
      onSuccess: useSkillMutationDone(() => {
        setScopeId(null);
        setChecked(false);
      }),
    }),
  );
  const error = isDefinedError(enable.error) ? enable.error : undefined;
  const taken = error?.code === "SKILL_NAME_TAKEN" ? error.data : undefined;
  const folderTaken = error?.code === "SKILL_FOLDER_TAKEN";
  const missing = checked && scopeId === null;
  const invalid = missing || taken !== undefined || folderTaken;
  useEffect(() => {
    if (taken !== undefined || folderTaken) {
      document.getElementById(ids.select)?.focus();
    }
  }, [taken, folderTaken, ids.select]);
  const submit = () => {
    if (enable.isPending) return;
    setChecked(true);
    if (scopeId === null) {
      document.getElementById(ids.select)?.focus();
      return;
    }
    enable.mutate({ scope: skill.scope.slug, name: skill.name, scopeId });
  };
  const name = skill.name;
  const targetName = scopes?.find((scope) => scope.id === scopeId)?.name ?? "";
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field data-invalid={invalid}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <ScopePicker
              id={ids.select}
              label={t`Scope to enable`}
              scopes={scopes ?? []}
              excludeIds={[
                skill.scope.id,
                ...skill.usedBy.map((used) => used.scope.id),
              ]}
              value={scopeId}
              disabled={scopes === undefined || enable.isPending}
              aria-invalid={invalid}
              aria-describedby={invalid ? ids.error : undefined}
              onValueChange={(value) => {
                setScopeId(value);
                if (enable.isError) enable.reset();
              }}
            />
          </div>
          <Button
            type="submit"
            disabled={scopes === undefined}
            isPending={enable.isPending}
          >
            <Trans>Enable</Trans>
          </Button>
        </div>
        {missing ? (
          <FieldError id={ids.error}>
            <Trans>Select a scope.</Trans>
          </FieldError>
        ) : folderTaken ? (
          <FieldError id={ids.error}>
            <Trans>
              {targetName} has an unsaved folder named {name}. Rename or remove
              it first.
            </Trans>
          </FieldError>
        ) : taken === undefined ? null : (
          <FieldError id={ids.error}>
            <Trans>
              {targetName} already has a skill named {name}.
            </Trans>{" "}
            <Link
              to="/skills/$scope/$name"
              params={{ scope: taken.scope, name: taken.name }}
              className="underline underline-offset-4"
            >
              <Trans>Open it</Trans>
            </Link>
          </FieldError>
        )}
      </Field>
      {enable.isError && taken === undefined && !folderTaken ? (
        <ErrorState
          message={t`The skill could not be enabled.`}
          onRetry={submit}
          isRetrying={enable.isPending}
        />
      ) : null}
    </form>
  );
}

function EnabledScopes({ skill }: { skill: SkillDto }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [requestedPage, setPage] = useState(1);
  const disable = useMutation(
    orpc.skills.disable.mutationOptions({ onSuccess: useSkillMutationDone() }),
  );
  const searchable = skill.usedBy.length > PAGE_SIZE;
  const needle = searchable ? query.trim().toLocaleLowerCase() : "";
  const matches = skill.usedBy.filter((used) =>
    used.scope.name.toLocaleLowerCase().includes(needle),
  );
  const page = clampPage(requestedPage, matches.length, PAGE_SIZE);
  const pendingId = disable.isPending ? disable.variables.scopeId : undefined;
  return (
    <>
      {searchable ? (
        <ListSearch
          value={query}
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
          label={t`Search enabled scopes`}
          placeholder={t`Search enabled scopes`}
        />
      ) : null}
      {matches.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">
          {skill.usedBy.length === 0 ? (
            <Trans>No other scope uses this skill</Trans>
          ) : (
            <Trans>No matching scopes</Trans>
          )}
        </p>
      ) : (
        <ul className="divide-y">
          {matches
            .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
            .map(({ scope }) => {
              const scopeName = scope.name;
              return (
                <li
                  key={scope.id}
                  className="flex min-h-11 items-center justify-between gap-3 py-1"
                >
                  <span className="min-w-0 flex-1 text-sm">
                    <ScopeLink scope={scope} compact />
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-me-2.5 pointer-coarse:h-11"
                    aria-label={t`Disable for ${scopeName}`}
                    isPending={pendingId === scope.id}
                    disabled={pendingId !== undefined && pendingId !== scope.id}
                    onClick={() => {
                      if (disable.isPending) return;
                      disable.mutate({
                        scope: skill.scope.slug,
                        name: skill.name,
                        scopeId: scope.id,
                      });
                    }}
                  >
                    <Trans>Disable</Trans>
                  </Button>
                </li>
              );
            })}
        </ul>
      )}
      {disable.isError ? (
        <ErrorState
          message={t`The skill could not be disabled.`}
          onRetry={() => {
            disable.mutate(disable.variables);
          }}
          isRetrying={disable.isPending}
        />
      ) : null}
      {matches.length > PAGE_SIZE ? (
        <TableFooter
          page={page}
          pageSize={PAGE_SIZE}
          total={matches.length}
          onPage={setPage}
        />
      ) : null}
    </>
  );
}
