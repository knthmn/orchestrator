---
title: Secrets
description: "Secrets that agents use in commands: grants to agents, scopes and triggers, values, redaction and its limits. Read before using or declaring a credential."
order: 7
---

# Secrets

Settings > Secrets (`/settings/secrets`) stores values granted to agents or triggers, such as a package registry token. Configure GitHub and Notion connections under [Integrations](integrations.md) instead. Secret tools cannot read connection credentials; connections have their own [grants](integrations.md#access).

## Secrets and access

- A secret has a **key** that never changes, such as `registry-publish`, a description and an optional value. Keys are unique across the app.
- The value is stored encrypted with `SECRETS_ENCRYPTION_KEY`. Nobody sees it again after it is saved.
- Leading and trailing spaces of a value are removed.
- A secret belongs to no scope. A new secret has no access: nobody can use it until someone adds access.
- **Access** lists the grants of a secret. A grant names one agent, one scope or one person [trigger](triggers.md) with a handler:
  - An agent grant follows the agent when it moves to another scope.
  - A scope grant covers the scope's current agents and the agents that join it later. An agent that leaves the scope loses that grant.
  - A trigger grant gives that trigger's handler the value and no agent access. Only people grant to triggers; administrators cannot. Deleting the trigger removes its grants. A trigger can also hold [private secrets](triggers.md#private-secrets), which are not listed here.
  - Archived agents use no secrets.
- Only people and [administrators](administration.md) grant and revoke access. Using a secret never allows an agent to grant it to others, and a message or trust policy cannot create a grant.
- Each grant records its issuing agent or person and time. A secret's **History** lists every grant, revocation and removal.
- In Settings, the list shows who has access to each secret, or **Nobody**. Search by key or description, filter to secrets that need a value, or filter by **Granted to** several scopes and agents. Open a secret to add or revoke access, set or delete its value, or delete it.
- Deleting a scope removes its grants and records them as removed in each secret's history. Deleting a secret removes all its grants.

## Agent tools

- **Every agent** lists the secrets it can use with `list_secrets`, which says whether the grant names the agent or its scope.
- **In commands:** the `secrets` parameter of `bash` maps environment variables to keys. `{"REGISTRY_TOKEN": "registry-publish"}` sets `REGISTRY_TOKEN` for that command only. A key that is not granted or has no value fails the call before the command runs.
- **Declaring:** every agent can declare a secret with `declare_secret`, for example for a token it needs from you. A declared secret is granted to the declaring agent only. While the secret is granted to the declaring agent only, that agent can change its description and set its value with `set_secret_value`; an unknown key is declared the same way. Once someone grants the secret to anyone else, or revokes the declarer's grant, only people and administrators change it. A key that another secret already has is refused. People enter and replace any value in Settings.
- **Administrators:** `list_all_grants` lists every secret with its grants. `grant_secret` and `revoke_secret` grant and revoke a secret for one agent (by address) or one scope (by slug), without your approval. Administrators also set or replace any value with `set_secret_value`, delete a value with `delete_secret_value`, change descriptions with `set_secret_description`, delete secrets with `delete_secret` and read a secret's grant history with `secret_history`. Value changes and deletions have no History entry. Managing a scope gives no secret tools.

## How values reach commands

- Grants and values are read on each command and each handler run. A change or revoked grant applies to the next one, in running and stopped machines alike. Revoking cannot recall copies that a command already made.
- The server supplies values to the invoked process, not to the machine’s persistent environment. The process can still save a copy.

## Redaction

- Redaction covers the secrets in Settings > Secrets and the private secrets of triggers.
- Tool output replaces each stored value with `[secret KEY]` before it is stored or sent to the model.
- Replaced or deleted values stay redacted until the server restarts.
- Redaction matches exact text only. Encoded or changed values pass through, and copies a command writes in the machine stay there.

**Warning:** redaction covers the values of all secrets, not only granted ones. An agent can find a short or guessable value it is not granted by printing candidates and watching for `[secret KEY]`. Store random tokens, not PINs or reused passwords.

## Encryption key

- A missing or malformed `SECRETS_ENCRYPTION_KEY` stops the server at startup.
- Before it answers its first request, the server checks that it can decrypt the stored values, and exits if the key is wrong. With no stored values, a wrong key goes unnoticed.
