---
title: Configuration
description: "The environment variables the server reads at startup and the DATA_DIR folder. Read to set up or change a deployment."
order: 1
---

# Configuration

The server validates these environment variables at startup:

| Variable                                      | Required           | Description                                                                                                                                                                                            |
| --------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_ORIGIN`                                 | Yes                | Public origin of the application, read at build time                                                                                                                                                   |
| `DATABASE_URL`                                | Yes                | PostgreSQL connection URL                                                                                                                                                                              |
| `DATA_DIR`                                    | Yes                | Folder for server data, such as agent machines, skills, chat attachments, Claude Code config folders and the docs in `$DATA_DIR/docs`, which the server replaces at every start. `data` in development |
| `CLAUDE_PATH`                                 | No                 | Path of the Claude Code `claude` program. `claude` from `PATH` by default                                                                                                                              |
| `EMAIL_CONNECTION_URL`                        | Yes                | `smtp://` or `smtps://` URL, or `ses://<region>` for Amazon SES                                                                                                                                        |
| `SYSTEM_EMAIL_FROM`                           | Yes                | Sender address, either `no-reply@example.com` or `Name <no-reply@example.com>`                                                                                                                         |
| `AUTH_SECRET`                                 | Yes                | Better Auth secret, at least 32 characters. Encrypts stored model credentials too                                                                                                                      |
| `SECRETS_ENCRYPTION_KEY`                      | Yes                | Base64 of 32 random bytes, for example `openssl rand -base64 32`. Encrypts agent secrets. Losing it loses the stored values                                                                            |
| `TRUSTED_PROXIES`                             | In production      | Comma-separated IPs or CIDRs of reverse proxies whose client IP headers are trusted                                                                                                                    |
| `AUTH_RATE_LIMIT`                             | No                 | `false` turns off auth rate limiting. Only for test suites                                                                                                                                             |
| `AUTH_DISABLE_SIGN_UP`                        | No                 | `true` by default: only existing users can sign in. `false` lets any email address create an account. See [Sign-up](sign-up.md)                                                                        |
| `EXPERIMENTAL_GUEST_WORKSPACE_FOR_NEW_AGENTS` | No                 | `false` by default. Enroll ordinary new agents in the Linux [guest workspace experiment](guest-workspace-experiment.md). Does not change existing agents.                                              |
| `MACHINE_ROOT_RECOVERY_FENCED_GENERATION`     | For the experiment | Unique UUID for a verified fenced replacement container. See the [operator procedure](guest-workspace-experiment.md#fence-before-enrollment-or-interrupted-state-recovery).                            |
| `LOG_LEVEL`                                   | No                 | Pino log level, `info` by default                                                                                                                                                                      |

`packages/web/.env.development` is committed with local-only defaults, so a new checkout runs without setup. Never put production values or credentials for shared infrastructure in it.
