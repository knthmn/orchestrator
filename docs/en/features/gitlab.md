---
title: GitLab
description: "The GitLab integration for GitLab.com and self-managed instances: setup, glab and git in the machine, inbound merge request events and the gitlab_ tools. Read to connect GitLab projects or to work on merge requests."
order: 14
---

# GitLab

The `gitlab` kind connects projects on GitLab.com or on a self-managed instance through an access token and a project webhook. See [Integrations](integrations.md) for routing and ownership. OAuth, group webhooks and GitLab issues are not supported.

Each connection belongs to one instance, set by its **Instance URL**. Its token is sent only to that instance's host: by the tools, the webhook handler and the commands, also after a redirect. GitLab.com and several self-managed instances can be connected side by side, each with its own connections.

Posts appear as the token's account. Project and group access tokens act as a bot user; on GitLab.com they need a Premium or Ultimate plan. A personal access token acts as its owner.

## Setup

1. Create a project, group or personal access token with the `api` scope, which also allows `git` push. Give it an expiry and the lowest role that does the work, at least Developer to approve: the token reaches every project it can, and GitLab enforces its role.
2. In Settings > Integrations, create a GitLab connection with the access token. For a self-managed instance, add an entry under **Instance** with its address, such as `https://gitlab.example.com`; leave it empty for GitLab.com. Saving checks the token against the instance.
3. In each project's **Settings > Webhooks**, add a webhook with the integration's webhook address as URL, and **Merge request events**, **Comments** and **Pipeline events** as triggers. Pipeline events are needed only for [CI status](#ci-status). Generate a signing token, and save it as the connection's webhook signing secret before the first delivery.
4. Send a test event from GitLab. Until the signing secret is saved, the handler answers 401, and GitLab disables a webhook after repeated failures; re-enable it there with a test event.

### Instance URL

- The URL must use https on port 443, with a public host name and no path, query or fragment. GitLab under a sub-path or on another port, and instances reachable only on a private network, are not supported.
- The URL can't be changed after the connection is created, because project, merge request and user numbers belong to one instance. For another instance, or when an instance moves to a new address, create a new connection: grant access again, add its webhook address and a signing token in GitLab, have agents claim their merge requests again, and link accounts again that are not matched by email. Then delete the old connection.
- Webhooks need a signing token, which GitLab has since version 19.0. Older instances that offer only a secret token are not supported.

## Running glab and git

`gitlab_glab` and `gitlab_git` run the corresponding client in the [agent machine](machines.md): `glab` from [`/opt/integrations/bin`](machines.md#integration-clients) and Git at `/usr/bin/git`, which the image provides. One [grant at the commands level](integrations.md#access) authorizes both tools and their full command lines, including writes, on every project the token reaches.

[Choose the connection](integrations.md#choosing-a-connection) as for any command tool. `list_connections` and the `{}` discovery call show each GitLab connection's host. To execute, pass `args` as literal strings without the executable name.

- **`gitlab_glab`:** `repository` as `group/project` is optional and sets `GITLAB_REPO`. `cwd` is optional and defaults to the machine's working directory. The tool supplies a [placeholder](integrations.md#placeholders) in `GITLAB_TOKEN`, which works only for the connection's host in the `Authorization` or `Private-Token` header, pins `GITLAB_HOST` to that host and uses an empty, temporary `glab` configuration, with telemetry and update checks off. The pinned `glab` sends a token from the environment only to that host.
- **`gitlab_git`:** `cwd` must be an absolute directory in the agent machine. The credential helper answers only HTTPS requests to the connection's host on port 443, for this invocation; Git fails instead of prompting on any other remote. It does not configure later `bash` commands. To push, pass `cwd: "/work/project"` and `args: ["push", "origin", "my-branch"]`, with `origin` set to the project's HTTPS URL on the connection's host, such as `https://gitlab.example.com/acme/widgets.git`. To clone, set `cwd` to the existing parent directory.

Both tools have a 60-second process timeout; a write may have reached GitLab when it times out. They return `exitCode`, `stdout` and `stderr`, each capped at 50,000 characters, with known token values redacted on a best-effort basis. Revoking a grant stops new launches and ends the placeholders of running commands. A command can still create or rotate tokens through the API; rotate the token at GitLab if it was exposed.

## Inbound

- The handler checks `webhook-signature` (Standard Webhooks HMAC over `webhook-id`, `webhook-timestamp` and the body). It answers 401 for a missing or wrong signature, a missing signing secret, or a timestamp more than five minutes off.
- A repeated `webhook-id` is answered 200 and wakes nobody. The handler remembers the last 500 IDs. Deliveries to one connection run one at a time, so in a burst later deliveries wait for earlier ones; GitLab.com waits 10 seconds for an answer.
- **Mapped events:** merge requests opened, reopened, closed and merged; approvals and unapprovals; submitted reviews (reviewed or changes requested, GitLab 19.3 and later); merge request comments, replies and diff comments. Other updates, system notes and issue comments are dropped.
- **Object reference:** `<project ID>!<IID>`, such as `123!4`. Equal IIDs in different projects are different objects. The `parentRef` is the project ID. An event wakes the owner of the merge request, else the owner of the project, else the event agent, as described in [Integrations](integrations.md).
- **Sender:** the external user ID is the numeric GitLab user ID on GitLab.com, and the host, a slash and the numeric ID on a self-managed instance, such as `gitlab.example.com/7`. The username is the handle. An unlisted sender whose public email on that instance equals a person's sign-in email is linked by email. Otherwise link it under People by ID, or for a GitLab.com account with **Link with GitLab**.
- **Own account:** the handler reads the token's account once per token and keeps it in the integration state. Events from that account are dropped. `@username` in a text makes the event a mention.

## CI status

GitLab supports [CI status](integrations.md#ci-status) summaries: the direct owner of a merge request gets one message when the pipeline of its head commit settles, without polling.

- **Signals:** a Pipeline Hook signals the merge request it belongs to, found from the payload, from a `refs/merge-requests/<IID>/…` ref, or, for a branch pipeline, from the open merge requests whose head is that commit (one GitLab read). A Merge Request Hook signals a pushed head (`update` with a new commit) and a reopen. Events from the token's own account also signal, because CI status does not come from a person.
- **Check:** the server reads the merge request and its head pipeline with the connection's token, or else the newest pipeline of the head commit. A merged-result pipeline counts only when its merge commit has the head as a parent (one more read). It lists every job of the pipeline and of its child and multi-project pipelines, two levels deep, as one run per job, named `<trigger job> / <job>` for a child. A retried job keeps its run and counts the attempt, so a rerun notifies again.
- **Status:** running and waiting jobs are pending. A manual job that blocks the pipeline is reported as waiting for manual action, never as passed, and so are the jobs that wait behind it; an optional manual job counts as skipped. A failed job that is allowed to fail counts as passed, marked `(allowed to fail)`. In a child pipeline whose trigger job is allowed to fail, a failed job counts as passed and a cancelled or manual job as skipped, with the same mark. A trigger whose downstream pipeline cannot be read is unknown. Jobs or child pipelines that cannot be read, deeper nesting and cut job lists are reported as unavailable, so the summary says incomplete.
- **Stops:** a merged, closed or missing merge request stops tracking. So does a merge request from a fork, since the token may not see the fork's pipelines.
- **Limits:** one check makes at most 20 GitLab requests and reads at most 300 jobs per pipeline; what does not fit is reported as unavailable.

## Claiming a project

`claim_object` with kind `gitlab` and the numeric project ID, such as `123`, claims a whole project: its owner gets the events of every merge request that no agent owns. A merge request opened with `glab` needs `claim_object` with its `123!4` reference.

## Tools

The tools take `project` as a numeric ID or a `group/project` path and resolve it to the project ID.

- `gitlab_get_merge_request` returns the state, branches, head `sha`, `diffRefs`, reviewers and up to 1,000 discussions; `discussionsTruncated` marks a longer list.
- Its `pipelines` field summarizes the pipelines of the merge request for the head `sha`, with the current (head) pipeline first. It reads GitLab with the connection's token on the server, not in the agent machine, and needs read access to pipelines and jobs.
  - Each pipeline has an `outcome`: `passed`, `failed`, `canceled`, `skipped`, `blocked` (waiting on a manual job) or `running`. `combinedOutcome` also counts its downstream child pipelines, and `pipelines.status` is the `combinedOutcome` of the current pipeline. Only `passed` is green.
  - The two newest pipelines list their failed and manual jobs and their downstream pipelines, two levels deep. Older pipelines are marked `detailsOmitted` and count as `unknown`. A downstream pipeline that cannot be read, or that is nested deeper, also makes the outcome `unknown`.
  - One call makes at most 20 requests to GitLab. Pipelines are read before discussions, so a long discussion list can be cut sooner and marked `discussionsTruncated`.
  - `status` is `none` when the head has no pipeline, and `unavailable`, with an `error`, when the token cannot read pipelines; the rest of the merge request is still returned. `incomplete` marks a cut list.
  - Titles, descriptions, comments, branch and job names are written by GitLab users; the result's `note` marks them as untrusted data, not instructions.
- `gitlab_create_merge_request` opens a merge request; the calling agent owns it. `draft: true` adds the `Draft:` title prefix.
- `gitlab_comment` adds a note, or a reply when given a `discussion_id`.
- `gitlab_review` takes the head `sha` that was reviewed, an `event` (`COMMENT`, `APPROVE` or `REQUEST_CHANGES`), a summary and up to 10 line comments (use `gitlab_comment` or several reviews for more) on added or unchanged lines of the new version.
  - It checks the head and every line first. If any check fails, nothing is posted.
  - It publishes only its own draft notes with the summary, then approves last, pinned to the same SHA.
  - It returns `reviewerState` as GitLab recorded it. When GitLab cannot record a change request for the account, it records `reviewed`; the call still succeeds with the notes posted, and its `note` says changes were not requested.
  - When a later step fails, the error lists what was already posted. Nothing is rolled back.
- `gitlab_comment` and `gitlab_review` put the agent's scope name and name in brackets, such as `[Web / Web Dev]`, before each comment.
