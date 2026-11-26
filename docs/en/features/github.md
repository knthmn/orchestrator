---
title: GitHub
description: "The GitHub integration: setup, gh in the machine, inbound events and the github_ tools. Read to connect a repository or to work on issues and pull requests."
order: 12
---

# GitHub

The `github` kind connects repositories through a token and a webhook. See [Integrations](integrations.md) for routing and ownership.

## Setup

1. Create a secret with a token that has access to issues, pull requests and contents.
2. Create a secret with a random value for the signing secret.
3. Create the integration with these two secrets.
4. In the repository or organization settings on GitHub, add a webhook:
   - **Address:** the integration's webhook address.
   - **Content type:** `application/json`.
   - **Secret:** the signing secret's value.
   - **Events:** Issues, Issue comments, Pull requests, Pull request reviews and Pull request review comments.
5. To let agents use `gh` with the same account, grant them the credential secret. They pass it as `GH_TOKEN` in the `bash` `secrets` parameter, for example `{"GH_TOKEN": "github"}`. The default image has no `gh`; add it to a custom image (see [Agent machines](machines.md)).

## Inbound

- The handler checks `X-Hub-Signature-256`. It answers 401 when the signature does not match or the signing secret has no value.
- **Mapped events:** issues opened and closed, issue and PR comments, PRs opened, closed and merged, submitted reviews and review comments. Empty comment-only reviews are dropped.
- **Object reference:** `owner/repo#N` in lower case, for issues and PRs alike.
- **Sender:** the external user ID is the numeric GitHub user ID, with the login as handle. The run log shows it for unknown senders, so it can be added under People.
- **Own account:** the handler reads the token's account once (`GET /user`) and keeps it in the integration state. Events sent by that account are dropped, so an agent's own comment does not wake it. `@login` in a text makes the event a mention.

## Tools

- `github_comment` and `github_review` put `[slug]` before the comment, the review and each line comment.
- `github_create_pull_request` leaves the PR body unchanged, since it becomes the squash commit message. The calling agent becomes the owner of the PR, so reviews and comments on it wake that agent.
- A PR opened with `gh` needs `claim_object` with its reference.
