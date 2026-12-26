---
title: Plane
description: "The Plane integration: setup with a personal access token, webhook events and the plane_ tools. Read to connect a Plane workspace or to work on Plane work items."
order: 14
---

# Plane

The `plane` kind reads and writes Plane work items and comments through API v1, with the personal access token of a Plane member. It works with self-hosted Plane, including the Community Edition, and with Plane Cloud. See [Integrations](integrations.md) for routing and ownership.

## Setup

1. In Plane, add a dedicated member for agents to the workspace and the projects they work in. Agent actions appear as this member.
2. Signed in as that member, create a personal access token in Profile settings > Personal access tokens.
3. In Settings > Integrations, create a Plane connection and grant it under Access to the scopes or agents that need it. Enter the token, and under **Workspace** the instance URL (such as `https://plane.example.com`, or `https://api.plane.so` for Plane Cloud) and the workspace slug (such as `acme` in `/acme/projects`).
4. Saving checks the token with `GET /api/v1/users/me/` and the workspace with its project list, and refuses a wrong token, an unknown workspace or an instance that does not answer.
5. As a workspace admin, create a webhook in Workspace settings > Webhooks with the integration's webhook address, and enable work item and work item comment events. Copy its secret key into the connection's signing secret.
6. Members whose Plane email equals their sign-in email are linked on their first event, through the workspace member list. Anyone else links their Plane account on their own page under People, so their comments wake agents.

The instance URL must use https and a public host name. It is the only host the connection's tools and handlers may call. Plane must be able to reach the webhook address.

## Webhook

- Requests without a valid `X-Plane-Signature` (HMAC-SHA256 of the body with the secret key) get 401.
- Plane retries a failed delivery up to five times with the same body. The handler drops a body it has already seen among the last 200.
- Events from other workspaces, and actions by the connection's own member, wake nobody.
- The webhook accepts up to 3,600 requests per hour.

## Events

- **Comments:** a new comment becomes `kind: "comment"` on `<project-id>/<work-item-id>`, with `parentRef` `<project-id>`. The text is the comment as plain text, with user mentions as `@<user-id>`. `mention: true` is set when the comment mentions the connection's member.
- **Assignment:** assigning a work item to the connection's member, on creation or later, becomes `kind: "work item assigned"` with `mention: true`.
- **Changes:** state changes and other assignee changes become `state changed` and `assignees changed` with `ownedOnly`, so only the work item's owner gets them.
- Other events, such as project, cycle and module events, are ignored.

## Claiming

`claim_object` accepts `<project-id>/<work-item-id>` and `<project-id>`. Claiming a project catches the events of its work items that no nearer owner has.

## Tools

Work item tools take a key such as `WEB-123`, or a work item UUID with `project`. Project arguments take a UUID or an identifier such as `WEB`. Text arguments are plain text; blank lines separate paragraphs.

- `plane_list_projects` lists the workspace's projects.
- `plane_get_project` returns a project with its states, labels and members, whose UUIDs the other tools take.
- `plane_search_work_items` searches work items by name or key, in the workspace or one project.
- `plane_get_work_item` returns a work item with its latest 50 comments.
- `plane_create_work_item` creates a work item with name, description, state, priority, assignees, labels and due date. The agent owns it.
- `plane_update_work_item` changes the same fields.
- `plane_comment` comments on a work item, with the agent's scope name and name in brackets, such as `[Web / Web Dev]`, before the text. The agent then owns the work item, unless another active agent owns it.

Plane allows 60 requests per minute per token by default. A tool that reaches the limit fails with the time to retry.

## Command access

Call `plane_command` with `args` such as `["api", "v1/workspaces/acme/projects/<project-id>/cycles/"]`. Add `connection` when [several connections](integrations.md#choosing-a-connection) have command access. It covers cycles, modules, links and the rest of API v1.

- The path starts with `v1/` and is relative to the instance's `/api/`. Pass `-X` or `--method` with `GET`, `POST`, `PATCH`, `PUT` or `DELETE`, and an inline JSON object after `-d` or `--data`. Without a method, the request is a GET, or a POST if data is present.
- The server sends the request to the connection's instance with the token and returns the status and the JSON body. The token does not reach the agent's machine.
- A command can do anything the token's member can do, in every workspace the member belongs to.
