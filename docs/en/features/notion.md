---
title: Notion
description: "The Notion integration: setup, events and the notion_ tools. Read to connect a Notion workspace or to work on Notion pages and comments."
order: 13
---

# Notion

The `notion` kind reads and writes pages and comments with the token of an internal Notion connection. See [Integrations](integrations.md) for routing and ownership.

## Setup

1. In Notion's developer portal, create an internal connection with these capabilities: read content, update content, insert content, read comments, insert comments, and read user information so messages name the person.
2. Share the pages the connection should see with it.
3. Store its token as a secret, such as `notion`. Create a Notion integration at the root scope with that credential. Leave the signing secret empty.
4. In the connection's Webhooks tab, create a subscription to the integration's webhook address, with `comment.created` and the page events.
5. Notion sends a verification token, which the server stores as `notion-signing`. Click **Show** next to the signing secret, paste the value into Notion's **Verify** form, and verify.
6. Under People, add the Notion user ID of each person, so their comments wake agents.

## Webhook

- Requests without a valid `X-Notion-Signature` get 401.
- A new subscription sends a new token. Click **Reset signing secret** first, then **Resend token** in Notion.
- The webhook accepts up to 3,600 requests per hour. The integration sets this limit; it cannot be changed in Settings.

## Events

- **Comments:** `comment.created` becomes `kind: "comment"` on `discussion:<id>`, with `parentRef` `page:<id>`. The text holds the comment text and the page link. `mention: true` is set when the comment mentions the connection.
- **Ancestors:** `ancestorRefs` lists the pages above the comment's page, through blocks and databases, with up to 12 lookups. The lookup stops at the first object the connection cannot read, or at an error.
- **Page events:** `page.created`, `page.content_updated`, `page.properties_updated`, `page.moved`, `page.deleted`, `page.undeleted`, `page.locked` and `page.unlocked` become `kind: "page.<event>"` on `page:<id>`, with `ownedOnly`.
- **Bots:** events by bots are dropped, including the connection's own posts.

## Tools

Tools accept `page:` and `discussion:` references, IDs and Notion URLs. The token stays in the server.

- `notion_comment` comments on a page, which starts a discussion, or replies in a discussion. The agent then owns the discussion, unless another active agent owns it. The tool writes the agent's name in brackets, such as `[Web Dev]`, before the text and drops the same prefix if the model added it, so agent instructions should not ask for a name prefix.
  - **Text:** `body` supports `**bold**`, `*italic*`, `` `code` `` and `[links](https://…)`. The tool sends it as Notion rich text.
  - **Mentions:** `<@notion-user-id>` anywhere in `body` mentions that person, for example `<@aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee>`. `list_people` gives the IDs. A mention that is not a Notion ID fails the call.
  - **Images:** `images` attaches up to 3 images to the comment.
- `notion_add_images` appends up to 5 images to a page, optionally under a heading and a line of text, for example one section of UI mockups.
- `notion_create_page` creates a page under a page or in a data source. The agent owns the page. `position: "top"` puts a subpage at the top of its parent page instead of the end.
- `notion_update_page` edits a page's Markdown by search-and-replace or full replace.
- `notion_set_properties` sets page properties.
- `notion_read_page` returns properties and Markdown, cut at 100,000 characters.
- `notion_list_comments` lists comments.
- `notion_search` searches Notion.

## Images

- `images` takes paths in the agent's machine under `/work` or `/attachments`. The server reads the files from the agent's folders and gives the tool their content, so a tool never sees other files. Symbolic links that point outside the folder are refused.
- Each image is a PNG, JPEG, GIF or WebP file of at most 5 MB, the limit of Notion's single-part upload. The server checks the file's content, not its name.
- A path outside the folders, a missing file, another type, a larger file or too many files fails the call before anything is posted.
