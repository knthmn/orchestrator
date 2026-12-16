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
- New secrets allow grants only in their own scope. Choose **Include child scopes** to let named agents and triggers in descendants receive grants. Eligibility alone never grants a value. Secrets present before inheritance controls keep their existing reach, recipients and grant sources.
- For agent commands, the nearest secret with the requested key wins. If it is unavailable to the caller, the caller cannot use a farther secret with that key. [Trigger grants](triggers.md) bind to the selected secret itself.
- Before narrowing grant eligibility, review the agents and triggers that lose access. Saving removes now-ineligible grants and unsupported delegations. Widening the scope later does not restore removed grants. Independent grants remain effective for recipients still eligible for the same secret.
- In Settings, secrets are grouped by scope. Search by key or description, or filter to secrets that need a value. The scope filter accepts several scopes and includes child scopes; a new secret defaults to the selected scope when exactly one is selected. **Move to scope** moves a secret and removes its grants to agents and triggers outside the new scope. The dialog lists those grants first.
- Secret rows show agent and trigger usage counts. Select **Used by** to search and page through linked recipients grouped by type and scope.

## Agent tools

- **Every agent** lists its granted secrets with `list_secrets`.
- **In commands:** the `secrets` parameter of `bash` maps environment variables to keys. `{"REGISTRY_TOKEN": "registry-publish"}` sets `REGISTRY_TOKEN` for that command only. A key that is not granted or has no value fails the call before the command runs.
- **Setting values:** every agent can set the value of a secret of its own scope with `set_secret_value`, for example a token or signing secret a service gave it. An unknown key is created in its scope. People enter and replace any value in Settings.
- **Shadowing:** an agent that does not manage its scope cannot create a key inherited from a scope above, with `set_secret_value` or as a trigger's signing secret. The new key would shadow the inherited secret for the whole scope. When a managing agent shadows one, the tool result says so.
- **Managing agents:** an agent that manages its scope manages the secrets of its scope and the scopes below, without your approval:
  - `list_all_secrets` lists them, marks which secrets above its scope it holds and can pass on, and marks a secret that shadows one above.
  - `declare_secret` declares a secret. `grant_secret` and `revoke_secret` grant and revoke it for agents of its scope and below.
  - `declare_secret` and `grant_secret` take an optional scope slug. Without one, `grant_secret` refuses a key that more than one visible scope has.

## Passing on grants

- A manager may grant or revoke a secret from a scope above its own only if it holds a grant on that exact secret, and only for agents in its managed tree. A same-key grant in another scope is not enough. The manager still cannot use secrets below its scope.
- Each grant records its issuing agent or person and time. In the secret editor, **Grant history** searches recipients, scopes and issuers. Open a recipient's **Grant details** to inspect every recorded grant, issuer and timestamp. Missing historical metadata is noted once per scope group. Agent tools also show the records.
- **Direct revoke:** `revoke_secret` removes all grant sources for the named recipient, including grants made by other managers or people. Unchecking an agent in Settings does the same.
- **Recursive cleanup:** losing a recipient's access removes unsupported grants it passed on. An independent grant to a downstream recipient preserves that recipient's access and the grants it passed on. Delegation cycles cannot preserve access without an independent source.
- Revocation and moving an agent or secret out of reach remove unsupported passed-on grants. Deleting a secret removes all its grants. Settings previews the cascade before saving, even when grant history is filtered or closed; `revoke_secret` reports the number removed.
- Archiving a manager or removing its Manages scope capability keeps its issued grants. Grants a manager made of its own scope's secrets or those below are independent of any grant it holds.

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
