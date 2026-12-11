import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  type SecretGrantDto,
} from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";
import { isWithin, scopeOptionLabel, scopeTree } from "@/lib/scopeTree";
import { cascadingGrants } from "@/lib/secretGrants";

export function SecretDialog({
  secret,
  agents,
  scopes,
  onSaved,
  onClose,
}: {
  secret?: SecretDto | undefined;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onSaved: (key: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [key, setKey] = useState(secret?.key ?? "");
  const [description, setDescription] = useState(secret?.description ?? "");
  const [agentIds, setAgentIds] = useState<string[]>(secret?.agentIds ?? []);
  const [scopeId, setScopeId] = useState(
    secret?.scopeId ??
      scopes.find((scope) => scope.parentId === null)?.id ??
      "",
  );
  const allowedAgents = agents.filter((agent) =>
    isWithin(scopes, agent.scopeId, scopeId),
  );
  const [keyInvalid, setKeyInvalid] = useState(false);
  const [descriptionInvalid, setDescriptionInvalid] = useState(false);
  const ids = {
    scope: useId(),
    key: useId(),
    keyHint: useId(),
    keyError: useId(),
    description: useId(),
    descriptionError: useId(),
  };

  const onSuccess = async ({ key: savedKey }: SecretDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
    onSaved(savedKey);
    onClose();
  };
  const create = useMutation(
    orpc.secrets.create.mutationOptions({ onSuccess }),
  );
  const update = useMutation(
    orpc.secrets.update.mutationOptions({ onSuccess }),
  );
  const save = secret === undefined ? create : update;

  const keyTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "KEY_TAKEN";
  const keyError = keyInvalid
    ? t`Enter a key of 1 to 64 letters, digits, dots, dashes or underscores.`
    : keyTaken
      ? t`Another secret in this scope already has this key. Choose another key.`
      : undefined;
  const maxDescription = SECRET_DESCRIPTION_MAX_LENGTH;
  const descriptionError = descriptionInvalid
    ? t`Enter a description of at most ${maxDescription} characters.`
    : undefined;
  const otherError =
    save.isError && !keyTaken
      ? t`The secret could not be saved. Try again.`
      : undefined;

  const submit = () => {
    const trimmedKey = key.trim();
    const trimmedDescription = description.trim();
    const badKey = secret === undefined && !SECRET_KEY_PATTERN.test(trimmedKey);
    const badDescription = trimmedDescription.length > maxDescription;
    setKeyInvalid(badKey);
    setDescriptionInvalid(badDescription);
    if (badKey || badDescription) return;
    if (secret === undefined) {
      create.mutate({
        scopeId,
        key: trimmedKey,
        description: trimmedDescription,
        agentIds: agentIds.filter((id) =>
          allowedAgents.some((agent) => agent.id === id),
        ),
      });
    } else {
      update.mutate({
        secretId: secret.id,
        description: trimmedDescription,
        grant: agentIds.filter((id) => !secret.agentIds.includes(id)),
        revoke: secret.agentIds.filter((id) => !agentIds.includes(id)),
      });
    }
  };

  const secretKey = secret?.key ?? "";
  const revoked = secret?.agentIds.filter((id) => !agentIds.includes(id)) ?? [];
  const cascading = cascadingGrants(secret?.grants ?? [], revoked);
  const cascadingIds = new Set(cascading.map((grant) => grant.id));
  const lostAgents = new Set(
    cascading
      .filter(
        (grant) =>
          !secret?.grants.some(
            (other) =>
              other.agentId === grant.agentId && !cascadingIds.has(other.id),
          ),
      )
      .map((grant) => grant.agentId),
  );
  const count = cascading.length;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {secret === undefined ? t`New secret` : t`Edit ${secretKey}`}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Agents use a secret by its key. Only the agents you choose can use
              it, and only agents in its scope or below can be chosen.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="secret-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {secret === undefined ? (
            <Field>
              <FieldLabel htmlFor={ids.scope}>
                <Trans>Scope</Trans>
              </FieldLabel>
              <OptionSelect
                id={ids.scope}
                value={scopeId}
                options={scopeTree(scopes).map((node) => ({
                  value: node.scope.id,
                  label: scopeOptionLabel(node),
                }))}
                onValueChange={(value) => {
                  setScopeId(value);
                  save.reset();
                }}
              />
            </Field>
          ) : null}
          {secret === undefined ? (
            <Field data-invalid={keyError !== undefined}>
              <FieldLabel htmlFor={ids.key}>
                <Trans>Key</Trans>
              </FieldLabel>
              <Input
                id={ids.key}
                value={key}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={keyError !== undefined}
                aria-describedby={
                  keyError === undefined
                    ? ids.keyHint
                    : `${ids.keyHint} ${ids.keyError}`
                }
                onChange={(event) => {
                  setKey(event.target.value);
                  save.reset();
                }}
              />
              <FieldDescription id={ids.keyHint}>
                <Trans>
                  For example github or notion. The key cannot change later.
                </Trans>
              </FieldDescription>
              {keyError === undefined ? null : (
                <FieldError id={ids.keyError}>{keyError}</FieldError>
              )}
            </Field>
          ) : null}
          <Field data-invalid={descriptionError !== undefined}>
            <FieldLabel htmlFor={ids.description}>
              <Trans>Description</Trans>
            </FieldLabel>
            <Input
              id={ids.description}
              value={description}
              autoComplete="off"
              aria-invalid={descriptionError !== undefined}
              aria-describedby={
                descriptionError === undefined
                  ? undefined
                  : ids.descriptionError
              }
              onChange={(event) => {
                setDescription(event.target.value);
              }}
            />
            {descriptionError === undefined ? null : (
              <FieldError id={ids.descriptionError}>
                {descriptionError}
              </FieldError>
            )}
          </Field>
          <FieldSet>
            <FieldLegend variant="label">
              <Trans>Agents that can use it</Trans>
            </FieldLegend>
            <ul className="space-y-2">
              {allowedAgents.length === 0 ? (
                <li className="text-sm text-muted-foreground">
                  <Trans>No agents are in this scope or below it.</Trans>
                </li>
              ) : null}
              {allowedAgents.map((agent) => (
                <AgentCheckbox
                  key={agent.id}
                  agent={agent}
                  checked={
                    agentIds.includes(agent.id) && !lostAgents.has(agent.id)
                  }
                  grants={
                    secret?.grants.filter(
                      (grant) => grant.agentId === agent.id,
                    ) ?? []
                  }
                  agents={agents}
                  passedOn={
                    cascadingGrants(secret?.grants ?? [], [agent.id]).length
                  }
                  removedGrantIds={cascadingIds}
                  disabled={lostAgents.has(agent.id)}
                  onChange={(checked) => {
                    setAgentIds((current) =>
                      checked
                        ? [...current, agent.id]
                        : current.filter((id) => id !== agent.id),
                    );
                  }}
                />
              ))}
            </ul>
          </FieldSet>
          {count === 0 ? null : (
            <p role="alert" className="text-sm text-destructive">
              <Plural
                value={count}
                one="Saving also removes # passed-on grant."
                other="Saving also removes # passed-on grants."
              />
            </p>
          )}
          {otherError === undefined ? null : (
            <p role="alert" className="text-sm text-destructive">
              {otherError}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="secret-form" isPending={save.isPending}>
            {secret === undefined ? (
              <Trans>Create secret</Trans>
            ) : (
              <Trans>Save secret</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgentCheckbox({
  agent,
  checked,
  onChange,
  grants,
  agents,
  passedOn,
  removedGrantIds,
  disabled,
}: {
  agent: AgentDto;
  grants: SecretGrantDto[];
  agents: AgentDto[];
  passedOn: number;
  removedGrantIds: Set<string>;
  disabled: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const name = agent.name;
  return (
    <li>
      <Field orientation="horizontal">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={onChange}
          disabled={disabled}
        />
        <FieldContent>
          <FieldLabel htmlFor={id}>
            {agent.archivedAt === null ? (
              name
            ) : (
              <Trans>{name} (archived)</Trans>
            )}
          </FieldLabel>
          {grants.map((grant) => (
            <GrantRecord
              key={grant.id}
              grant={grant}
              agents={agents}
              removed={removedGrantIds.has(grant.id)}
            />
          ))}
          {passedOn === 0 ? null : (
            <FieldDescription>
              <Plural
                value={passedOn}
                one="Passed on: # grant"
                other="Passed on: # grants"
              />
            </FieldDescription>
          )}
        </FieldContent>
      </Field>
    </li>
  );
}

function GrantRecord({
  grant,
  agents,
  removed,
}: {
  grant: SecretGrantDto;
  agents: AgentDto[];
  removed: boolean;
}) {
  const { i18n } = useLingui();
  const issuer = agents.find((agent) => agent.id === grant.grantedByAgentId);
  const name = issuer?.name ?? grant.grantedByName;
  const when = grant.grantedAt;
  const [now] = useState(() => Date.now());
  const granter =
    issuer === undefined ? (
      name
    ) : (
      <Link
        to="/agents/$agentId"
        params={{ agentId: issuer.id }}
        className="underline-offset-4 hover:underline"
      >
        {name}
      </Link>
    );
  const days =
    when === null ? 0 : Math.round((when.getTime() - now) / 86_400_000);
  const relative = new Intl.RelativeTimeFormat(i18n.locale, {
    numeric: "auto",
  }).format(days, "day");
  return (
    <FieldDescription className={removed ? "text-destructive" : undefined}>
      {name === null ? (
        <Trans>Granted before grants were recorded</Trans>
      ) : (
        <Trans>Granted by {granter}</Trans>
      )}
      {when === null ? null : (
        <>
          {" "}
          {"("}
          <time
            dateTime={when.toISOString()}
            title={new Intl.DateTimeFormat(i18n.locale, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(when)}
          >
            {relative}
          </time>
          {")"}
        </>
      )}
      {removed ? (
        <>
          {" "}
          <Trans>Removed with its issuing grant</Trans>
        </>
      ) : null}
    </FieldDescription>
  );
}
