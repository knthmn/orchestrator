---
title: Attachments
description: "Files that people attach to chat messages, where agents find them, and their limits."
order: 5
---

# Attachments

Users attach files to their messages in an agent's chat with **Attach files**, by pasting, or by dropping them on the message box. Agents cannot attach files to their messages.

- **Limits:** any file type, at most 25 MB per file and 10 files per message. A message can have files and no text.
- **Storage:** files are stored in `$DATA_DIR/attachments/<id>/<name>`, outside the agents' machines. Back up this folder with the database. Resetting or deleting an agent's machine leaves attachments in place, and the chat keeps showing them.
- **Agent view:** after the message text, the agent gets a system line `[attachments of m42]` and one line per file with its path in the machine, type and size, for example `- /attachments/<id>/screenshot.png (image/png, 182 KB)`. Quoted messages list their files the same way.
- **Images:** images are not sent to the model inline. The agent opens them with `read`. Host-side integration tools cannot upload files directly from `/work` for agents in the [guest workspace experiment](../setup/guest-workspace-experiment.md). They can still read `/attachments`.
- **Chat view:** PNG, JPEG, GIF and WebP files whose content matches their type show as images. Other files download.
- **Access:** only signed-in users can open attachments. Others' attachments open only after the message is sent.
- **Cleanup:** uploaded files that are never sent are removed after 24 hours. Sent files are kept without a limit.

## Security

- Every machine mounts all of `$DATA_DIR/attachments` read-only at `/attachments`. Every agent, and every command it runs, can read every attachment, including ones sent to other agents.
- **Do not attach files that only one agent may see.**
- Secret redaction does not cover file content.
