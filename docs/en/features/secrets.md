---
title: Raw secrets
description: "Secrets that agents use in commands: scopes, grants, values, redaction and its limits. Read before using or declaring a credential."
order: 7
---

# Raw secrets

Settings > Raw secrets (`/settings/secrets`) stores values granted to agents or triggers, such as a package registry token. Configure GitHub and Notion connections under [Integrations](integrations.md) instead. Raw-secret management tools cannot list, read or grant connection credentials.

## Secrets and scopes

- A secret has a **key** that never changes, such as `registry-publish`, a description, an optional value, and the agents that may use it.
- The value is stored encrypted with `SECRETS_ENCRYPTION_KEY`. Nobody sees it again after it is saved.
- Leading and trailing spaces of a value are removed.
- Every secret belongs to one **scope**. A key is unique within its scope. Two scopes can each have a secret with the same key.
- A secret can be granted only to agents and triggers of its own scope. Agents of other scopes cannot see or use it.
- In Settings, secrets are grouped by scope. Search by key or description, or filter to secrets that need a value. The scope filter accepts several scopes; a new secret defaults to the selected scope when exactly one is selected. **Move to scope** moves a secret and removes all its grants to agents and triggers. The dialog lists those grants first.
- Secret rows show agent and trigger usage counts. Select **Used by** to search and page through linked recipients grouped by type.
- Each grant records its issuing agent or person and time.

## Agent tools

- **Every agent** lists its granted secrets with `list_secrets`.
- **In commands:** the `secrets` parameter of `bash` maps environment variables to keys. `{"REGISTRY_TOKEN": "registry-publish"}` sets `REGISTRY_TOKEN` for that command only. A key that is not granted or has no value fails the call before the command runs.
- **Setting values:** every agent can set the value of a secret of its own scope with `set_secret_value`, for example a token or signing secret a service gave it. An unknown key is created in its scope. People enter and replace any value in Settings.
- **Managing agents:** an agent that manages its scope manages the secrets of its scope, without your approval:
  - `list_all_secrets` lists them with the agents they are granted to.
  - `declare_secret` declares a secret. `grant_secret` and `revoke_secret` grant and revoke it for agents of its scope.
- **Revoking:** `revoke_secret` removes the grant for the named agent, whoever made it. Unchecking an agent in Settings does the same. Deleting a secret removes all its grants. Moving an agent to another scope removes its grants.

## How values reach commands

- Grants and values are read on each command and each handler run. A change or revoked grant applies to the next one, in running and stopped machines alike.
- The server supplies values to the invoked process, not to the machine’s persistent environment. The process can still save a copy.

## Redaction

- Tool output replaces each stored value with `[secret KEY]` before it is stored or sent to the model.
- Replaced or deleted values stay redacted until the server restarts.
- Redaction matches exact text only. Encoded or changed values pass through, and copies a command writes in the machine stay there.

**Warning:** redaction covers the values of all secrets, not only granted ones. An agent can find a short or guessable value it is not granted by printing candidates and watching for `[secret KEY]`. Store random tokens, not PINs or reused passwords.

## Encryption key

- A missing or malformed `SECRETS_ENCRYPTION_KEY` stops the server at startup.
- Before it answers its first request, the server checks that it can decrypt the stored values, and exits if the key is wrong. With no stored values, a wrong key goes unnoticed.
