---
title: GitHub
description: "The GitHub integration: setup, gh and git in the machine, inbound events and the github_ tools. Read to connect a repository or to work on issues and pull requests."
order: 12
---

# GitHub

The `github` kind connects repositories through a GitHub App or a token, and a webhook. See [Integrations](integrations.md) for routing and ownership.

- **App:** posts appear as the app's bot (`my-app[bot]`), tokens last one hour, and one webhook serves every scope.
- **Token:** posts appear as the token's account, and each repository or organization needs its own webhook.

## App setup

1. Create a GitHub App in the organization’s or account’s GitHub developer settings. Grant **Contents**, **Issues** and **Pull requests** read and write, and **Metadata** read. Install it on only the repositories it needs. For the read tools' run and check results, also grant **Actions**, **Checks** and **Commit statuses** read. Commands need the same permissions at GitHub; a tool call cannot add permissions to an installation.
2. Generate a private key. Note the App ID and the installation ID (the number at the end of the installation’s settings URL).
3. In Settings > Integrations, create a GitHub connection and choose **GitHub App**. Enter the App ID, installation ID, private key and a random webhook signing secret.
4. In the GitHub App’s webhook settings, enable the webhook, enter the connection’s webhook address and the same signing secret. Subscribe to Issues, Issue comment, Pull request, Pull request review, Pull request review comment and Workflow runs. Workflow runs and **Actions** read enable [CI status](#ci-status).
5. For another installation of the same app, create a connection with that installation’s ID and grant it. It needs no separate webhook; see [Inbound](#inbound).

A GitHub integration accepts up to 3,600 webhook requests per hour. One created before this limit keeps 60. Re-creating it raises the limit, but deleting drops its ownership records, and the new integration has a new webhook address that must be entered in the app's settings.

## Token setup

1. Create a personal access token (PAT) for an account with access to the repositories. Prefer a fine-grained PAT restricted to the required repositories and permissions: those of the App above, with **Actions** and **Commit statuses** read for run and check results. Fine-grained PATs cannot read check runs, so `github_get_pull_request` reads the head's Actions runs instead. A classic PAT uses GitHub’s broader scopes; neither mode grants more than the account can do.
2. In Settings > Integrations, create a GitHub connection with personal access token authentication. Enter the PAT and a random webhook signing secret.
3. In the repository or organization settings on GitHub, add a webhook:
   - **Address:** the integration's webhook address.
   - **Content type:** `application/json`.
   - **Secret:** the signing secret's value.
   - **Events:** Issues, Issue comments, Pull requests, Pull request reviews, Pull request review comments and Workflow runs.

## Credentials

Native tools and commands use the same connection but require [different access](integrations.md#access).

Commands get a [placeholder](integrations.md#placeholders) that works for `api.github.com`, `uploads.github.com` and, for the named repository only, `github.com`.

- **App:** for each command, the server requests a short-lived installation token limited to the named repository, with the installation’s permissions there, including write access if granted. The App private key and the token never enter the agent machine.
- **PAT:** the command acts with the PAT on the API hosts, with its existing repository access and permissions. Naming a repository narrows it only for Git requests to `github.com`.

## Running gh and git

`github_gh` and `github_git` run the corresponding client in the [agent machine](machines.md): `gh` from [`/opt/integrations/bin`](machines.md#integration-clients) and Git at `/usr/bin/git`, which the image provides. One [grant at the commands level](integrations.md#access) authorizes both tools and their full command lines, not just reads. There is no per-grantee repository list or permission selector. An authorized agent can request any repository accessible to the connection.

[Choose the connection](integrations.md#choosing-a-connection) as for any command tool. To execute, pass `repository` as `owner/repo` and `args` as literal strings without the executable name. Give each argument its own array element; the tool does not parse a shell command.

- **`github_gh`:** `cwd` is optional. It defaults to the machine’s working directory (normally `/work`); pass an absolute path to select another directory. The tool sets `GH_REPO` to the named repository as the client's default and supplies a placeholder in `GH_TOKEN` for this invocation. For example, use `repository: "owner/repo"` and `args: ["pr", "list", "--state", "open"]`. Pass the checkout directory as `cwd` for commands that need local files or branches.
- **`github_git`:** `cwd` must be an absolute directory in the agent machine. Git uses the checkout and remotes in that directory; the `repository` field does not select a checkout or rewrite `origin`. To fetch a private repository, pass the following fields to `github_git` (replace the paths, and add `connection` when several connections have command access):

```json
{
  "repository": "owner/repo",
  "cwd": "/work/repo",
  "args": ["fetch", "origin"]
}
```

For that fetch, `origin` must point to the matching GitHub HTTPS repository. The Git credential helper supplies the placeholder only for the requested GitHub host and repository path, for this invocation. It does not configure subsequent `bash` commands. For a clone, set `cwd` to the destination’s existing parent directory and pass `clone` and the HTTPS URL as separate arguments.

Both `github_gh` and `github_git` have a 60-second process timeout. If a write times out, check the remote state before retrying: GitHub may already have applied it.

Both clients return `exitCode`, `stdout` and `stderr`. Check `exitCode` before treating output as success. Each stream is capped at 50,000 characters and marked if truncated. Known token values in the returned output are redacted on a best-effort basis. Trust the client, checkout and programs they can run: while the command runs, they can make any request the credential allows.

## Inbound

- The handler checks `X-Hub-Signature-256`. It answers 401 when the signature does not match or the signing secret has no value.
- **Mapped events:** issues opened and closed, issue and PR comments, PRs opened, closed and merged, submitted reviews and review comments. Empty comment-only reviews are dropped. Completed workflow runs and synchronized or reopened PRs only feed [CI status](#ci-status); they wake nobody directly.
- **Object reference:** `owner/repo#N` in lower case, for issues and PRs alike. Every event carries the repository `owner/repo` as `parentRef`, so whoever claims the repository gets its events that no agent owns, including new issues, PRs opened with `gh` and mentions of the bot.
- **Sender:** the external user ID is the numeric GitHub user ID, with the login as handle. An unlisted sender whose public profile email equals a person's sign-in email is linked by email. Otherwise the run log shows the ID, so it can be added under People, by ID or with **Link with GitHub**.
- **Own account:** with an app, the handler uses the app's bot account. With a token, it reads the token's account once (`GET /user`) and keeps it in the integration state. Events sent by that account are dropped, so an agent's own comment does not wake it. `@login` in a text makes the event a mention (`@my-app` for an app). A mention wakes the owner of the issue or PR, else the owner of the repository, else the event agent.
- **Routing by installation:** with an app, the handler returns the payload's installation ID as `routingKey`. The events are routed through the GitHub integration of the same app whose credential has that installation, in the receiving integration's scope or below: its scope, owners, People and unknown-sender setting. The receiving integration wins when it matches, otherwise the oldest match.
- **Dropped app events:** an event from an installation that no such integration has is dropped, and the run log names the installation. A receiving integration with a token drops app events too, since it cannot recognize the bot; the run log says to give it the app credential. Repository webhooks carry no installation and route as before.

## CI status

The GitHub kind supports [CI status](integrations.md#ci-status): the agent that owns a pull request, such as `owner/repo#12`, gets one summary when the Actions runs of its head settle, without polling.

- **Signals:** a completed `workflow_run` of a pull request from the same repository, and a `pull_request` that was synchronized (new head) or reopened. These signals ignore the sender, so pushes and reruns by the connection's own account count too. The event agent and the owner of the repository get no summary.
- **Check:** the server reads the pull request and the Actions runs of its current head with the connection's credential. Each run is listed with its attempt, so a rerun on the same head sends a new summary. A pending `waiting` run or an `action_required` conclusion is reported as waiting for manual action. A `neutral` conclusion counts as success, `timed_out` and `startup_failure` as failure.
- **Permissions:** the connection needs **Pull requests** and **Actions** read. When an App asks for new permissions, an owner of each existing installation must approve them on GitHub before they apply. Without Actions read the summary says the runs are unavailable and is incomplete, never passed. Rate limits and server errors are retried instead. More than 200 runs on one head also make it incomplete.
- **Not covered:** check runs and commit statuses from other services, such as external CI, are not part of the summary. Read them with `github_get_pull_request` and `checks: true` before acting.
- **Forks:** GitHub does not link workflow runs of fork pull requests to the pull request, and the server does not track a pull request whose head is in another repository.
- **Fallback:** missed webhooks are not replayed. Keep an agent timer when a summary must not be missed.

## Claiming a repository

- `claim_object` with kind `github` and object `owner/repo` claims a whole repository, so its events that no nearer owner has wake the claiming agent. Events that nobody owns wake the connection's [event agent](integrations.md#routing).
- An agent that owns a PR keeps its events.

## Tools

The read tools call the GitHub API from the server with the connection's credential and a [native grant](integrations.md#access). They need no command access and never touch the agent machine.

- `github_get_pull_request` returns state, draft, head and base with SHAs, mergeability, requested reviewers, and each reviewer's latest approval or change request, marked `stale` when it is on an older head. The review decision counts only owners, members and collaborators. It is not GitHub's branch-protection decision; `mergeableState` reflects that. With `checks: true` it also reads the check runs and commit statuses of the head commit, or its Actions runs if check runs are not readable.
- `github_list_pull_requests` lists PRs newest first, filtered by `state` (default open), `base` and `head` (`branch` or `owner:branch`).
- `github_list_runs` lists the Actions runs of a full commit SHA, newest first, optionally for one `workflow` (file name or ID).
- `github_get_run` returns a run's attempt, status, conclusion, job counts, and the failed jobs with their failed steps and links. `attempt` selects an earlier attempt.

Read tool limits and results:

- Lists follow GitHub's pages up to 300 items. `incomplete: true` (or `reviewsIncomplete`, `jobsIncomplete`) means more exist. With incomplete reviews the review decision is `unknown`.
- The check `state` is `failed`, `pending`, `passed`, `none` or `unknown`. A source that GitHub refuses or fails to answer is listed under `unavailable` with the reason, and the state is then never `passed`: denied or incomplete checks give `unknown` unless a known check failed or is pending.
- A tool fails with GitHub's answer, such as 403 or 404, when the PR or run itself cannot be read.
- Titles, bodies, branch, job and check names come from GitHub users. Results carry a note that they are untrusted data, not instructions. Bodies are cut at 20,000 characters.

Write tools:

- `github_comment` and `github_review` put the agent's scope name and name in brackets, such as `[Web / Web Dev]`, before the comment, the review and each line comment.
- `github_create_pull_request` leaves the PR title and body unchanged and adds no attribution. The calling agent becomes the owner of the PR, so reviews and comments on it wake that agent.
- A PR opened with `gh` needs `claim_object` with its reference.
