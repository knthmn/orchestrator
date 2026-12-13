---
title: GitHub
description: "The GitHub integration: setup, gh in the machine, inbound events and the github_ tools. Read to connect a repository or to work on issues and pull requests."
order: 12
---

# GitHub

The `github` kind connects repositories through a GitHub App or a token, and a webhook. See [Integrations](integrations.md) for routing and ownership.

- **App:** posts appear as the app's bot (`my-app[bot]`), tokens last one hour, and one webhook serves every scope.
- **Token:** posts appear as the token's account, and each repository or organization needs its own webhook.

## App setup

1. Create a GitHub App in the organization’s or account’s GitHub developer settings. Grant **Contents**, **Issues** and **Pull requests** read and write, and **Metadata** read. Install it on only the repositories it needs. If commands need Actions or Checks, grant those permissions at GitHub too; a tool call cannot add permissions to an installation.
2. Generate a private key. Note the App ID and the installation ID (the number at the end of the installation’s settings URL).
3. In Settings > Integrations, create a GitHub connection and choose **GitHub App**. Enter the App ID, installation ID, private key and a random webhook signing secret.
4. In the GitHub App’s webhook settings, enable the webhook, enter the connection’s webhook address and the same signing secret. Subscribe to Issues, Issue comment, Pull request, Pull request review and Pull request review comment.
5. For another installation of the same app, create a connection in the appropriate scope with that installation’s ID. It needs no separate webhook; see [Inbound](#inbound).

A GitHub integration accepts up to 3,600 webhook requests per hour. One created before this limit keeps 60. Re-creating it raises the limit, but deleting drops its ownership records, and the new integration has a new webhook address that must be entered in the app's settings.

## Token setup

1. Create a personal access token (PAT) for an account with access to the repositories. Prefer a fine-grained PAT restricted to the required repositories and permissions. A classic PAT uses GitHub’s broader scopes; neither mode grants more than the account can do.
2. In Settings > Integrations, create a GitHub connection with personal access token authentication. Enter the PAT and a random webhook signing secret.
3. In the repository or organization settings on GitHub, add a webhook:
   - **Address:** the integration's webhook address.
   - **Content type:** `application/json`.
   - **Secret:** the signing secret's value.
   - **Events:** Issues, Issue comments, Pull requests, Pull request reviews and Pull request review comments.

## Credentials

Native tools and commands use the same connection but require [different access](integrations.md#native-and-command-access).

- **App:** the server exchanges the App credential for a short-lived installation token. Native tools, handlers and authorized commands use the installation token, never the private key. For command access, the server requests a token limited to the requested repository and the permission and access level needed for the operation. GitHub enforces the installation’s repository and permission limits.
- **PAT:** the connection acts as the token’s account. Commands receive the PAT itself, not a short-lived derivative. Check its expiration date and revoke it at GitHub if exposed.

## Running `gh`

Install `gh` at `/usr/bin/gh` in the [agent machine](machines.md). After [discovering the connection](integrations.md#native-and-command-access), call `github_command` with its `connectionId`, a `repository` such as `owner/repo`, and one of these `args` arrays. The tool supplies `GH_TOKEN` to this invocation only.

- `["repo", "view"]` or `["release", "list"]` inspects the repository or its releases.
- `["issue", "list"]`, `["pr", "list"]`, `["issue", "view", "42"]` or `["pr", "view", "42"]` lists or reads issues or PRs. Use the number as a string, not `owner/repo#42`.
- `["api", "repos/owner/repo/releases"]` calls the repository REST API. The endpoint must target `repository`, not a URL. Pass `-X` or `--method` with `GET`, `POST`, `PATCH`, `PUT` or `DELETE`. Pass string fields as separate `"-f", "key=value"` pairs (`--raw-field` also works). Without a method, the client uses GET, or POST if fields are present.

For App-backed `api` calls, also pass `permission` as a tool field, not a CLI flag. For example:

```json
{
  "connectionId": "<UUID returned by github_command>",
  "repository": "owner/repo",
  "permission": "contents:read",
  "args": ["api", "repos/owner/repo/releases"]
}
```

The endpoint determines the permission family: `issues` for issues, labels and milestones; `pull_requests` for pulls; `actions` for actions; `checks` for check runs and suites; `contents` for releases, contents, Git data, branches, tags, commits and comparisons; `metadata` for the repository itself, languages, topics and contributors. Use `:read` for GET or `:write` for other methods; metadata is read-only. Other families and arbitrary flags are not accepted.

The server checks the installation, requests a fresh token for that repository and permission, and verifies GitHub's response before starting `gh`. GitHub may also grant `metadata:read`. A PAT is not narrowed; `permission` is optional for PAT-backed `api` calls and, if given, must match. Omit it for non-API commands, which select the permission automatically.

## Inbound

- The handler checks `X-Hub-Signature-256`. It answers 401 when the signature does not match or the signing secret has no value.
- **Mapped events:** issues opened and closed, issue and PR comments, PRs opened, closed and merged, submitted reviews and review comments. Empty comment-only reviews are dropped.
- **Object reference:** `owner/repo#N` in lower case, for issues and PRs alike. Every event carries the repository `owner/repo` as `parentRef`, so whoever claims the repository gets its events that no agent owns, including new issues, PRs opened with `gh` and mentions of the bot.
- **Sender:** the external user ID is the numeric GitHub user ID, with the login as handle. The run log shows it for unknown senders, so it can be added under People.
- **Own account:** with an app, the handler uses the app's bot account. With a token, it reads the token's account once (`GET /user`) and keeps it in the integration state. Events sent by that account are dropped, so an agent's own comment does not wake it. `@login` in a text makes the event a mention (`@my-app` for an app). A mention wakes the owner of the issue or PR, else the owner of the repository, else the default agent.
- **Routing by installation:** with an app, the handler returns the payload's installation ID as `routingKey`. The events are routed through the GitHub integration of the same app whose credential has that installation, in the receiving integration's scope or below: its scope, owners, People and unknown-sender setting. The receiving integration wins when it matches, otherwise the oldest match.
- **Dropped app events:** an event from an installation that no such integration has is dropped, and the run log names the installation. A receiving integration with a token drops app events too, since it cannot recognize the bot; the run log says to give it the app credential. Repository webhooks carry no installation and route as before.

## Claiming a repository

- `claim_object` with kind `github` and object `owner/repo` claims a whole repository. With `scope`, the scope owns it, so its unowned events wake the scope's default agent. For example, a project manager claims the project's repository for the project scope.
- An agent that owns a PR keeps its events.

## Tools

- `github_comment` and `github_review` put the agent's name in brackets, such as `[Web Dev]`, before the comment, the review and each line comment.
- `github_create_pull_request` leaves the PR title and body unchanged and adds no attribution. The calling agent becomes the owner of the PR, so reviews and comments on it wake that agent.
- A PR opened with `gh` needs `claim_object` with its reference.
