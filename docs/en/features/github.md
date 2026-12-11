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

1. Create the root scope's GitHub integration, so it has a webhook address. It needs the app credential of step 5 before it handles events.
2. On GitHub, under Settings > Developer settings > GitHub Apps of the organization or account, create an app:
   - **Webhook URL:** the root integration's webhook address.
   - **Webhook secret:** a random value. Store it as a secret too.
   - **Repository permissions:** Contents, Issues and Pull requests read and write; Metadata read.
   - **Events:** Issues, Issue comment, Pull request, Pull request review and Pull request review comment.
3. Generate a private key and download the `.pem` file. Note the app ID.
4. Install the app on the organization or the repositories. The installation ID is the number at the end of the installation's settings URL.
5. Store the credential as one secret whose value is JSON, for example built with `jq -c -n --arg key "$(cat my-app.private-key.pem)" '{appId: 123, installationId: 456, privateKey: $key}'`. A key pasted on one line is accepted.
6. Edit the integration: choose that secret as its credential and the webhook secret as its signing secret.
7. **Another scope:** install the same app on that scope's organization or repositories, and create the scope's GitHub integration with a credential for that installation. It needs no webhook of its own: events are routed by installation, see [Inbound](#inbound).

A GitHub integration accepts up to 3,600 webhook requests per hour. One created before this limit keeps 60. Re-creating it raises the limit, but deleting drops its ownership records, and the new integration has a new webhook address that must be entered in the app's settings.

## Token setup

1. Create a secret with a token that has access to issues, pull requests and contents.
2. Create a secret with a random value for the signing secret.
3. Create the integration with these two secrets.
4. In the repository or organization settings on GitHub, add a webhook:
   - **Address:** the integration's webhook address.
   - **Content type:** `application/json`.
   - **Secret:** the signing secret's value.
   - **Events:** Issues, Issue comments, Pull requests, Pull request reviews and Pull request review comments.

## Credentials

- **Minting:** the server turns the app credential into an installation token (an RS256 JWT, then `POST /app/installations/{id}/access_tokens`). It keeps the token in memory until 5 minutes before it expires or the secret's value changes, and hides it from agents like a secret value. Tools and handlers get only the token, never the private key.
- **Errors:** a malformed credential, a key that is not the app's RSA key, or a GitHub error fails the tool call or the run with a message that names the field or GitHub's answer. After a failure, the server tries again only after a minute or when the secret's value changes.
- **`gh` in the machine:** grant agents a token secret, which they pass as `GH_TOKEN` in the `bash` `secrets` parameter, for example `{"GH_TOKEN": "github"}`. `gh` then uses that token's account, also with an app. Never grant the app credential: it is not a token. The default image has no `gh`; add it to a custom image (see [Agent machines](machines.md)).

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
