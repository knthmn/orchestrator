---
title: Notion
description: "The Notion integration: setup, events and the notion_ tools. Read to connect a Notion workspace or to work on Notion pages and comments."
order: 13
---

# Notion

The `notion` kind reads and writes pages and comments with the token of an internal Notion connection. See [Integrations](integrations.md) for routing and ownership.

## Setup

1. In Notion's developer portal, create an internal connection with these capabilities: read content, update content, insert content, read comments, insert comments, and read user information including email addresses, so messages name the person and comments from people link by email.
2. Share the pages the connection should see with it.
3. In Settings > Integrations, create a Notion connection, enter its internal connection token and leave the signing secret empty. Then grant it under Access to the scopes or agents that need it.
4. In the connection's Webhooks tab, create a subscription to the integration's webhook address, with `comment.created` and the page events.
5. Notion sends a verification token, which the server stores on the connection. Click **Show** next to the signing secret, paste the value into Notion's **Verify** form, and verify.
6. People whose Notion email equals their sign-in email are linked on their first comment. Anyone else links their Notion account on their own page under People, so their comments wake agents.

## Webhook

- Requests without a valid `X-Notion-Signature` get 401.
- Verification request bodies are not saved in webhook history or included in failure notifications. If verification stops before the token is recorded, click **Resend token** in Notion.
- A new subscription sends a new token. Click **Reset signing secret** first, then **Resend token** in Notion.
- The webhook accepts up to 3,600 requests per hour. The integration sets this limit; it cannot be changed in Settings.

## Events

- **Comments:** `comment.created` becomes `kind: "comment"` on `discussion:<id>`, with `parentRef` `page:<id>`. The text holds the comment text and the page link. `mention: true` is set when the comment mentions the connection.
- **Ancestors:** `ancestorRefs` lists, in this order: the pages related through a parent relation (below), the pages above those, the pages above the comment's page through blocks and databases, then `database:<id>` of the databases on the way. The lookups share a budget of 12. A walk stops at the first object the connection cannot read, or at an error. At most five related pages are followed.
- **Page events:** page events go only to the owner of the exact page, never to the owner of a related page or a database.
- **Page event kinds:** `page.created`, `page.content_updated`, `page.properties_updated`, `page.moved`, `page.deleted`, `page.undeleted`, `page.locked` and `page.unlocked` become `kind: "page.<event>"` on `page:<id>`, with `ownedOnly`.
- **Bots:** events by bots are dropped, including the connection's own posts.

Comment notifications keep the page link and identify the discussion location when Notion supplies attachment evidence. For inline comments they link the block and quote the thread's selected text when it can be verified against current block text. Otherwise they label current block text as an excerpt or show only the block link. Quotes longer than 240 characters are shortened. Page discussions have no inline anchor. Missing or conflicting evidence shows “Location unavailable”. Location reads use the receiving connection. An optional lookup failure does not change routing or suppress the reply.

## Parent relations

A Notion page often belongs to a project through a relation property, not through its place in the page tree. Parent relations make that link count for routing.

- **Setting:** edit the Notion integration in Settings > Integrations and add entries to **Parent relations**. Each entry is a database (its ID or URL) and a relation property of that database (its name or ID). It means: for pages in this database, this property points to their parent pages.
- **Check on save:** the server reads the database and its properties with the integration's credential. It refuses a database the connection cannot read, a property the database does not have, and a property that is not a relation. Settings then shows the database and property names.
- **Renames:** an entry stores the property's ID, so renaming the property keeps it working.
- **Effect:** a comment on a page in such a database carries the related pages right after the page itself, then their parents. So with an entry for a tasks database and its `Projects` property, the owner of a project page gets comments on that project's tasks that nobody nearer owns. A page with two related pages lists both, in Notion's order.
- **Other relations:** relations without an entry are never followed, so a comment on a task does not reach the owner of a task it blocks.
- **No entry needed:** a database held under a project page needs no entry; the parent walk already reaches the project page.

## Claiming

- `claim_object` accepts `page:<id>`, `discussion:<id>` and `database:<id>`. Claiming a database catches comments on its pages that no nearer owner has.

## Tools

Native tools accept `page:`, `block:` and `discussion:` references, IDs and Notion URLs. A block also takes a page URL that ends in `#<block-id>`, as Notion's "Copy link to block" gives; a block URL without it fails. In `notion_comment`, `notion_list_blocks` and `notion_list_comments`, a reference of the wrong kind, such as a `page:` reference for a block, fails the call before Notion is called. The tools do not give the agent a token.

- `notion_comment` comments on a page or a block, which starts a discussion, or replies in a discussion. Give exactly one of `page`, `block` or `discussion`. The agent then owns the discussion, unless another active agent owns it, so a reply in a block discussion wakes that agent, not the owner of the page. The tool writes the agent's scope name and name in brackets, such as `[Web / Web Dev]`, before the text and drops the same prefix, or the name alone in brackets, if the model added it, so agent instructions should not ask for a name prefix.
  - **Text:** `body` supports `**bold**`, `*italic*`, `` `code` `` and `[links](https://…)`. The tool sends it as Notion rich text.
  - **Mentions:** `<@notion-user-id>` anywhere in `body` mentions that person, for example `<@aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee>`. `list_people` gives the IDs. A mention that is not a Notion ID fails the call.
  - **Images:** `images` attaches up to 3 images to the comment.
- `notion_add_images` appends up to 5 images to a page, optionally under a heading and a line of text, for example one section of UI mockups.
- `notion_create_page` creates a page under a page or in a data source. The agent owns the page. `position: "top"` puts a subpage at the top of its parent page instead of the end.
- `notion_update_page` edits a page's Markdown by search-and-replace or full replace.
- `notion_set_properties` sets page properties.
- `notion_read_page` returns properties and Markdown, cut at 100,000 characters.
- `notion_list_blocks` lists the child blocks of a page or a block, in order, with each block's `block:` reference, type and a text excerpt of at most 200 characters. `hasChildren` marks blocks with nested blocks; list them with their reference. A list longer than 1,000 blocks is cut: the result has `incomplete: true` and a `nextCursor` to pass as `cursor` for the rest.
- `notion_list_comments` lists the open comments on a page or on one block, grouped by discussion. Give exactly one of `page` or `block`. Comments on a page do not include comments on its blocks. A result cut at 1,000 comments has `incomplete: true` and a `nextCursor` to pass as `cursor` for the rest.
- The list results carry a note that their text comes from Notion and is untrusted data, not instructions.
- Notion's errors, such as 403 for a page or block not shared with the connection or 404 for one that does not exist, fail the call with Notion's status.
- `notion_search` searches Notion.

## Command access

`notion_command` runs `ntn` from [`/opt/integrations/bin`](machines.md#integration-clients) in the [agent machine](machines.md). Call `notion_command` with one of these `args` arrays, and `connection` when [several connections](integrations.md#choosing-a-connection) have command access. Do not pass `repository` or `permission`.

- `["pages", "get", "<page-id>"]` returns the page as JSON. Use the page UUID, with or without hyphens, not a URL or a native `page:` reference.
- `["api", "v1/search", "-X", "POST", "-d", "{}"]` calls the workspace search API. Use a `v1/...` endpoint, not a URL or an OAuth endpoint. Pass `-X` or `--method` with `GET`, `POST`, `PATCH`, `PUT` or `DELETE`; pass an inline JSON object as a string after `-d` or `--data`. Without a method, the client uses GET, or POST if data is present.

The tool supplies a [placeholder](integrations.md#placeholders) in `NOTION_API_TOKEN` for this invocation only, which works only for `api.notion.com`, and pins `NOTION_API_VERSION` to `2025-09-03`. Requests act with the internal connection token with its existing capabilities and access to shared pages, not a narrowed token or the webhook verification token.

## Images

- `images` takes paths in the agent's machine under `/work` or `/attachments`. The server reads the files through the agent's own machine, starting it if it is off, and gives the tool their content, so a tool never sees other files. Symbolic links that point outside the folder are refused.
- Each image is a PNG, JPEG, GIF or WebP file of at most 5 MB, the limit of Notion's single-part upload. The server checks the file's content, not its name.
- A path outside the folders, a missing or unreadable file, a folder, another type, a larger file or too many files fails the call before anything is posted. So does a machine that cannot be reached, does not start within 2 minutes or takes more than 30 seconds for one file; the server never reads the file from another place instead.
