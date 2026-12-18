import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
import { PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { TextField } from "@/components/page/TextField";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { RelativeTime } from "@/components/ui/relative-time";
import { ScopePicker } from "@/components/ui/scope-picker";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { ConnectionIdFact } from "./ConnectionIdFact";
import { FallbackAgentFact } from "./FallbackAgent";
import { GoogleAccess } from "./GooglePermissions";

type Action = "rename" | "move" | "unlink";

export function useStartLink(key: string) {
  return useMutation({
    ...orpc.oauth.startLink.mutationOptions({
      onSuccess: ({ url }) => {
        window.location.assign(url);
      },
    }),
    retry: false,
    mutationKey: ["oauth-start-link", key],
  });
}

export function AccountConnectionHeader({
  integration,
  account,
  onUnlinked,
}: {
  integration: IntegrationDto;
  account: OAuthAccountDto;
  onUnlinked: () => void;
}) {
  const { t } = useLingui();
  const session = authClient.useSession();
  const owner = session.data?.user.id === account.owner.id;
  const [action, setAction] = useState<Action>();
  const reconnect = useStartLink(integration.id);
  const ownerName = account.owner.name;
  const start = () => {
    reconnect.mutate({ integrationId: integration.id });
  };
  const close = () => {
    setAction(undefined);
  };
  return (
    <>
      <PageHeader
        title={integration.name}
        status={
          account.reconnectRequiredAt === null ? undefined : (
            <StateIndicator state="attention">
              <Trans>Reconnect required</Trans>
            </StateIndicator>
          )
        }
        actions={
          owner && account.reconnectRequiredAt !== null ? (
            <Button isPending={reconnect.isPending} onClick={start}>
              <Trans>Reconnect</Trans>
            </Button>
          ) : undefined
        }
        menu={
          owner ? (
            <>
              {account.reconnectRequiredAt === null ? (
                <DropdownMenuItem onClick={start}>
                  <Trans>Reconnect</Trans>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onClick={() => {
                  setAction("rename");
                }}
              >
                <Trans>Rename</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setAction("move");
                }}
              >
                <Trans>Move to another scope</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setAction("unlink");
                }}
              >
                <Trans>Unlink</Trans>
              </DropdownMenuItem>
            </>
          ) : undefined
        }
      />
      {reconnect.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Sign-in could not start. Try again.</Trans>
        </p>
      ) : null}
      {account.reconnectRequiredAt === null ? null : (
        <p className="max-w-prose text-sm text-muted-foreground">
          <Trans>
            The provider rejected this connection{" "}
            <RelativeTime date={account.reconnectRequiredAt} />. Agent commands
            with this account fail until {ownerName} reconnects it.
          </Trans>
        </p>
      )}
      {owner || session.isPending ? null : (
        <p className="text-sm text-muted-foreground">
          {t`Only ${ownerName} can change this account.`}
        </p>
      )}
      {action === "rename" ? (
        <RenameDialog integration={integration} onClose={close} />
      ) : null}
      {action === "move" ? (
        <MoveDialog integration={integration} onClose={close} />
      ) : null}
      {action === "unlink" ? (
        <UnlinkDialog
          integration={integration}
          account={account}
          onClose={close}
          onUnlinked={onUnlinked}
        />
      ) : null}
    </>
  );
}

export function AccountConnectionFacts({
  integration,
  account,
  owner,
}: {
  integration: IntegrationDto;
  account: OAuthAccountDto;
  owner: ScopeDto | undefined;
}) {
  const reconnect = useStartLink(integration.id);
  const session = authClient.useSession();
  const missing = account.missingScopes.join(" ");
  const isOwner = session.data?.user.id === account.owner.id;
  const reconnectButton = (
    <Button
      variant={account.provider === "google" ? "outline" : "ghost"}
      size="sm"
      isPending={reconnect.isPending}
      onClick={() => {
        reconnect.mutate({ integrationId: integration.id });
      }}
    >
      <Trans>Reconnect to grant</Trans>
    </Button>
  );
  const reconnectError = reconnect.isError ? (
    <p role="alert" className="w-full text-sm text-destructive">
      <Trans>Sign-in could not start. Try again.</Trans>
    </p>
  ) : null;
  return (
    <>
      <Facts>
        <Fact label={<Trans>Auth mode</Trans>}>
          {account.provider === "google" ? (
            <Trans>Google account</Trans>
          ) : (
            <Trans>OAuth account</Trans>
          )}
        </Fact>
        <Fact
          label={
            account.provider === "google" ? (
              <Trans>Google app</Trans>
            ) : (
              <Trans>OAuth app</Trans>
            )
          }
        >
          <Link
            to="/settings/oauth-apps"
            className="underline underline-offset-2"
          >
            {account.appName}
          </Link>
        </Fact>
        <Fact label={<Trans>Account</Trans>}>
          {account.verified ? (
            account.accountLabel
          ) : (
            <StateIndicator state="quiet">
              <Trans>Account not verified</Trans>
            </StateIndicator>
          )}
        </Fact>
        <Fact label={<Trans>Owner</Trans>}>{account.owner.name}</Fact>
        <Fact label={<Trans>Scope</Trans>}>
          <ScopeLink scope={owner} />
        </Fact>
        <ConnectionIdFact id={integration.id} />
        <Fact label={<Trans>Fallback agent</Trans>}>
          <FallbackAgentFact
            integration={integration}
            scope={owner}
            editable={isOwner}
          />
        </Fact>
        <Fact label={<Trans>Linked</Trans>}>
          <RelativeTime date={account.linkedAt} />
        </Fact>
        <Fact label={<Trans>Last refresh</Trans>}>
          {account.reconnectRequiredAt !== null ? (
            <StateIndicator state="failed">
              <Trans>Rejected</Trans>
            </StateIndicator>
          ) : account.refreshedAt === null ? (
            <Trans>Never</Trans>
          ) : (
            <RelativeTime date={account.refreshedAt} />
          )}
        </Fact>
      </Facts>
      <Section
        title={
          account.provider === "google" ? (
            <Trans>Access</Trans>
          ) : (
            <Trans>Granted scopes</Trans>
          )
        }
        count={
          account.provider === "google"
            ? undefined
            : account.grantedScopes.length
        }
        action={
          account.provider === "google" &&
          account.missingScopes.length > 0 &&
          isOwner
            ? reconnectButton
            : undefined
        }
      >
        {account.provider === "google" ? (
          <div className="space-y-2">
            <GoogleAccess account={account} />
            {reconnectError}
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            <p className="font-mono [overflow-wrap:anywhere]">
              {account.grantedScopes.join(" ") || "-"}
            </p>
            {account.missingScopes.length === 0 ? null : (
              <div className="flex flex-wrap items-center gap-3">
                <StateIndicator state="attention">
                  <Plural
                    value={account.missingScopes.length}
                    one="# missing scope"
                    other="# missing scopes"
                  />
                </StateIndicator>
                <span className="font-mono [overflow-wrap:anywhere]">
                  {missing}
                </span>
                {isOwner ? reconnectButton : null}
                {reconnectError}
              </div>
            )}
          </div>
        )}
      </Section>
    </>
  );
}

function RenameDialog({
  integration,
  onClose,
}: {
  integration: IntegrationDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [name, setName] = useState(integration.name);
  const nameInput = useRef<HTMLInputElement>(null);
  const save = useMutation(
    orpc.integrations.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onClose();
      },
    }),
  );
  const nameTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "NAME_TAKEN";
  return (
    <FormDialog
      title={<Trans>Rename connection</Trans>}
      submitLabel={<Trans>Save</Trans>}
      submitDisabled={name.trim() === ""}
      isPending={save.isPending}
      error={
        save.isError && !nameTaken
          ? t`The connection could not be renamed.`
          : undefined
      }
      onClose={onClose}
      onSubmit={() => {
        save.mutate(
          { integrationId: integration.id, name: name.trim() },
          {
            onError: (error) => {
              if (isDefinedError(error) && error.code === "NAME_TAKEN")
                requestAnimationFrame(() => nameInput.current?.focus());
            },
          },
        );
      }}
    >
      <TextField
        required
        maxLength={200}
        label={t`Connection name`}
        ref={nameInput}
        value={name}
        error={
          nameTaken
            ? t`This scope already has an account connection with this name.`
            : undefined
        }
        onChange={(event) => {
          setName(event.target.value);
          save.reset();
        }}
      />
    </FormDialog>
  );
}

function MoveDialog({
  integration,
  onClose,
}: {
  integration: IntegrationDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const id = useId();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const [scopeId, setScopeId] = useState(integration.scopeId);
  const changed = scopeId !== integration.scopeId;
  const move = useMutation(
    orpc.oauth.move.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onClose();
      },
    }),
  );
  const [attempted, setAttempted] = useState(false);
  const grants = integration.commandGrants.length;
  const name = integration.name;
  return (
    <FormDialog
      title={<Trans>Move {name}</Trans>}
      submitLabel={<Trans>Move connection</Trans>}
      isPending={move.isPending}
      error={
        attempted && !changed
          ? t`Choose another scope.`
          : move.isError
            ? isDefinedError(move.error) && move.error.code === "NAME_TAKEN"
              ? t`The scope already has an account connection named ${name}. Rename one of them first.`
              : t`The connection could not be moved. Try again.`
            : undefined
      }
      onClose={onClose}
      onSubmit={() => {
        setAttempted(true);
        if (!changed) return;
        move.mutate({ integrationId: integration.id, scopeId });
      }}
    >
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id}>
          <Trans>Scope</Trans>
        </FieldLabel>
        <ScopePicker
          id={id}
          label={t`Scope`}
          scopes={scopes.data?.scopes ?? []}
          value={scopeId}
          onValueChange={(value) => {
            if (value !== null) setScopeId(value);
            setAttempted(false);
            move.reset();
          }}
        />
      </Field>
      <div role="status">
        {changed ? (
          <p className="flex gap-2 text-sm">
            <AlertTriangleIcon
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-attention"
            />
            {grants > 0 ? (
              <Plural
                value={grants}
                one="Moving removes # command grant, all owned objects and the fallback agent."
                other="Moving removes # command grants, all owned objects and the fallback agent."
              />
            ) : (
              <Trans>
                Moving removes all owned objects and the fallback agent.
              </Trans>
            )}
          </p>
        ) : null}
      </div>
    </FormDialog>
  );
}

function UnlinkDialog({
  integration,
  account,
  onClose,
  onUnlinked,
}: {
  integration: IntegrationDto;
  account: OAuthAccountDto;
  onClose: () => void;
  onUnlinked: () => void;
}) {
  const queryClient = useQueryClient();
  const name = integration.name;
  const appName = account.appName;
  const grants = integration.commandGrants.length;
  const unlink = useMutation(
    orpc.oauth.unlink.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
        onUnlinked();
      },
    }),
  );
  return (
    <ConfirmDialog
      title={<Trans>Unlink {name}?</Trans>}
      description={
        <>
          {account.revokes ? (
            <Trans>Its tokens are revoked at {appName} and deleted here.</Trans>
          ) : (
            <Trans>
              Its tokens are deleted here. {appName} has no revocation endpoint,
              so revoke the access at the provider.
            </Trans>
          )}{" "}
          <Plural
            value={grants}
            _0=""
            one="Its command grant is deleted. "
            other="Its # command grants are deleted. "
          />
          <Trans>
            Access tokens already given to commands stay valid until they
            expire.
          </Trans>
        </>
      }
      confirmLabel={<Trans>Unlink</Trans>}
      onClose={onClose}
      onConfirm={() => {
        unlink.mutate({ integrationId: integration.id });
      }}
      isPending={unlink.isPending}
      error={
        unlink.isError ? (
          <Trans>The account could not be unlinked. Try again.</Trans>
        ) : undefined
      }
    />
  );
}
