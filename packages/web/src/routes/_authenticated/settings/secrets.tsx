import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";

import { ScopeFilter } from "@/components/scope/ScopeFilter";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { DeleteSecretDialog } from "./-secrets/DeleteSecretDialog";
import { MoveSecretDialog } from "./-secrets/MoveSecretDialog";
import { SecretDialog } from "./-secrets/SecretDialog";
import { ValueDialog } from "./-secrets/ValueDialog";

export const Route = createFileRoute("/_authenticated/settings/secrets")({
  component: SecretsPage,
  validateSearch: z.object({ scope: z.string().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Secrets`) }] }),
});

type OpenDialog =
  | { kind: "new" }
  | {
      kind: "edit" | "value" | "move" | "deleteValue" | "delete";
      secret: SecretDto;
    }
  | undefined;

function SecretsPage() {
  const { t } = useLingui();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const [dialog, setDialog] = useState<OpenDialog>();
  const [notice, setNotice] = useState("");
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const agentList = agents.data?.agents ?? [];
  const scopeList = scopes.data?.scopes ?? [];
  const triggerList = triggers.data?.triggers ?? [];
  const filterScope = scopeList.find((scope) => scope.slug === search.scope);
  const all = secrets.data?.secrets ?? [];
  const list =
    search.scope === undefined
      ? all
      : all.filter((secret) => secret.scopeId === filterScope?.id);

  const close = () => {
    setDialog(undefined);
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <CardTitle>
            <h2>
              <Trans>Secrets</Trans>
            </h2>
          </CardTitle>
          <CardDescription>
            <Trans>
              Credentials, such as API tokens, that agents use in their
              commands. Values are stored encrypted and never shown again.
              Commands in the machines of agents get the real value and can copy
              it.
            </Trans>
          </CardDescription>
        </div>
        <Button
          ref={newButtonRef}
          disabled={!agents.isSuccess || !scopes.isSuccess}
          onClick={() => {
            setNotice("");
            setDialog({ kind: "new" });
          }}
        >
          <PlusIcon aria-hidden />
          <Trans>New secret</Trans>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ScopeFilter
          scopes={scopeList}
          value={search.scope}
          onValueChange={(scope) => {
            void navigate({ search: scope === undefined ? {} : { scope } });
          }}
        />
        {secrets.isPending ||
        agents.isPending ||
        scopes.isPending ||
        triggers.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            <Trans>Loading secrets…</Trans>
          </p>
        ) : secrets.isError ||
          agents.isError ||
          scopes.isError ||
          triggers.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The secrets could not be loaded. Reload the page.</Trans>
          </p>
        ) : list.length === 0 && all.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No secrets in this scope. Choose another scope, or create one.
            </Trans>
          </p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No secrets yet. Create one, or ask an agent that manages its scope
              to declare the secrets your agents need.
            </Trans>
          </p>
        ) : (
          <ul className="divide-y">
            {list.map((secret) => (
              <SecretRow
                key={secret.id}
                secret={secret}
                agents={agentList}
                scopes={scopeList}
                onAction={(kind) => {
                  setNotice("");
                  setDialog({ kind, secret });
                }}
              />
            ))}
          </ul>
        )}
      </CardContent>

      {dialog?.kind === "new" ? (
        <SecretDialog
          agents={agentList}
          scopes={scopeList}
          onSaved={(key) => {
            setNotice(t`Saved the secret ${key}.`);
          }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <SecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          agents={agentList}
          scopes={scopeList}
          onSaved={(key) => {
            setNotice(t`Saved the secret ${key}.`);
          }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "value" ? (
        <ValueDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          onClose={close}
          onSaved={(key) => {
            close();
            setNotice(t`Saved the value of ${key}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "move" ? (
        <MoveSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          scopes={scopeList}
          agents={agentList}
          triggers={triggerList}
          onClose={close}
          onMoved={(key, scopeName) => {
            setNotice(t`Moved the secret ${key} to ${scopeName}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "delete" || dialog?.kind === "deleteValue" ? (
        <DeleteSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          what={dialog.kind === "delete" ? "secret" : "value"}
          onClose={close}
          onDeleted={(key) => {
            const deletedSecret = dialog.kind === "delete";
            close();
            setNotice(
              deletedSecret
                ? t`Deleted the secret ${key}.`
                : t`Deleted the value of ${key}.`,
            );
            if (deletedSecret) {
              requestAnimationFrame(() => {
                newButtonRef.current?.focus();
              });
            }
          }}
        />
      ) : null}
    </Card>
  );
}

function SecretRow({
  secret,
  agents,
  scopes,
  onAction,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onAction: (
    kind: "edit" | "value" | "move" | "deleteValue" | "delete",
  ) => void;
}) {
  const { t, i18n } = useLingui();
  const key = secret.key;
  const names = agents
    .filter((agent) => secret.agentIds.includes(agent.id))
    .map((agent) => agent.name)
    .join(", ");
  const triggers = secret.triggerNames.join(", ");
  const scope = scopes.find((item) => item.id === secret.scopeId);
  const setAt =
    secret.valueSetAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(secret.valueSetAt);

  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">
          <span className="font-mono font-medium">{key}</span>
          <span className="text-sm text-muted-foreground">
            {" · "}
            <Trans>
              Scope <ScopeLink scope={scope} />
            </Trans>
          </span>
        </p>
        {secret.description === "" ? null : (
          <p className="text-sm break-words">{secret.description}</p>
        )}
        <p className="text-sm text-muted-foreground">
          {setAt === undefined ? (
            <Trans>No value</Trans>
          ) : (
            <Trans>Value set on {setAt}</Trans>
          )}
          {" · "}
          {names === "" ? (
            <Trans>No agent can use it</Trans>
          ) : (
            <Trans>Used by {names}</Trans>
          )}
          {triggers === "" ? null : (
            <>
              {" · "}
              <Trans>Triggers: {triggers}</Trans>
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onAction("value");
          }}
        >
          {setAt === undefined ? (
            <Trans>Set value</Trans>
          ) : (
            <Trans>Replace value</Trans>
          )}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Actions for ${key}`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => {
                onAction("edit");
              }}
            >
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                onAction("move");
              }}
            >
              <Trans>Move to scope</Trans>
            </DropdownMenuItem>
            {setAt === undefined ? null : (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  onAction("deleteValue");
                }}
              >
                <Trans>Delete value</Trans>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                onAction("delete");
              }}
            >
              <Trans>Delete secret</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
