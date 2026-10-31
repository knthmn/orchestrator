# Agent Orchestrator

A web application built on TanStack Start, with PostgreSQL, email one-time-code sign-in, and Lingui internationalisation.

## Packages

| Package                                 | Description                 |
| --------------------------------------- | --------------------------- |
| [@agent-orchestrator/web](packages/web) | Web application — port 3000 |

## Setup

### Prerequisites

- [Vite+](https://viteplus.dev/guide/) (`vp`), which manages the Node.js version in `.node-version` and the pnpm version in `package.json`
- [Docker](https://www.docker.com/)
- [Bearer](https://docs.bearer.com/guides/installation/) (optional, for local security scanning)

### Getting started

1. Clone the repository

2. Install dependencies

   ```sh
   vp install
   ```

3. Optionally start the bundled development services (PostgreSQL, Mailpit)

   ```sh
   vp run dev-containers
   ```

   See the [Docker Compose reference file](development/docker-compose.yaml) for the full list of services and default ports. The default port bindings match the package `.env.development` file. You can run these bundled services or provide compatible local containers yourself.

4. Push the database schema

   ```sh
   cd packages/web

   # Load the local development environment
   vpx @dotenvx/dotenvx run -f .env.development -- vp exec drizzle-kit push

   # Or provide a database URL directly
   DATABASE_URL=$(./get-some-database-url) vp exec drizzle-kit push
   ```

5. Start the application from `packages/web`

   ```sh
   vp dev
   ```

The application can be accessed on <http://localhost:3000/>. Emails are sent to the Mailpit web interface on <http://localhost:8025/> with the default docker compose setup.

### Environment

`packages/web/.env.development` is committed so a new checkout runs without reconstructing its environment. It contains local-only defaults and must never hold production values or credentials for shared infrastructure.

The server validates its environment at startup (`packages/web/src/env.ts` and `packages/web/src/shared-env.ts`):

| Variable               | Required      | Description                                                                         |
| ---------------------- | ------------- | ----------------------------------------------------------------------------------- |
| `VITE_ORIGIN`          | Yes           | Public origin of the application, read at build time                                |
| `DATABASE_URL`         | Yes           | PostgreSQL connection URL                                                           |
| `DATA_DIR`             | Yes           | Folder for server data, such as Claude Code config folders. `data` in development   |
| `CLAUDE_PATH`          | No            | Path of the Claude Code `claude` program. `claude` from `PATH` by default           |
| `EMAIL_CONNECTION_URL` | Yes           | `smtp://` or `smtps://` URL, or `ses://<region>` for Amazon SES                     |
| `SYSTEM_EMAIL_FROM`    | Yes           | Sender address, either `no-reply@example.com` or `Name <no-reply@example.com>`      |
| `AUTH_SECRET`          | Yes           | Better Auth secret, at least 32 characters. Also encrypts stored model credentials  |
| `TRUSTED_PROXIES`      | In production | Comma-separated IPs or CIDRs of reverse proxies whose client IP headers are trusted |
| `AUTH_RATE_LIMIT`      | No            | Set to `false` to turn off auth rate limiting. Only test suites should do this      |
| `LOG_LEVEL`            | No            | Pino log level, `info` by default                                                   |

### Model providers

Agents use the model providers connected in Settings > Model providers (`/settings/models`): Anthropic subscriptions and OpenAI-compatible endpoints. Credentials are stored encrypted in PostgreSQL with a key derived from `AUTH_SECRET`. After `AUTH_SECRET` changes, sign in to each subscription again and enter each endpoint key again. Provider environment variables such as `ANTHROPIC_API_KEY` are ignored.

Anthropic subscriptions send their requests through the Claude Code CLI (`claude -p`), using code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code) (see `packages/web/src/server/vendor/pi-claude-code/UPSTREAM.md`). Install Claude Code on the server, for example with `brew install --cask claude-code` or `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH`. Settings warns when the server cannot find it.

- The sign-in stays in Settings. Each request runs `claude` with the access token of its connection in `CLAUDE_CODE_OAUTH_TOKEN` and the connection's own config folder, `$DATA_DIR/claude/<connection id>`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The agent's tools are listed to the model, and each tool call returns to the agent.
- `claude` runs in an empty folder, `$DATA_DIR/claude/<connection id>/workspace`. Claude Code adds an environment description (working directory, git state, platform, shell) to each request; the server removes it before the request reaches Anthropic. Claude Code still adds its billing header, an identity line, the model name and the date.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

### Model tiers

Agents ask for a tier, not a model. Under Model tiers on the same Settings page, choose the model of the `small`, `medium` and `large` tier: a connection, one of its models, and a thinking level.

- `medium` is required: once set, it cannot be cleared. `small` and `large` can be cleared.
- A tier without a model, or with a model that its endpoint no longer lists, cannot answer: its requests end in an error. An empty `small` or `large` tier does not use `medium`, and no tier has a fallback model.
- Removing a connection removes it from every tier that uses it.
- A change applies from the next model request, also in running sessions.

Server code gets the models from `cradle.modelTiers.models()` and asks for a tier with `tierModel("medium")`, which is the model reference `{ provider: "tier", modelId: "medium" }`. Assistant messages record the real connection and model that answered.

## Development

### Internationalization

Every UI facing string must be internationalized using Lingui. Default locale message catalog is not committed. Application code must not use the global Lingui instance. Use `useLingui()` in components, and `getI18n()` or an injected instance elsewhere; this is enforced by lint.

### Code quality and testing

Formatting, linting, and type checking are enforced in CI. They run together with:

```sh
vp check
```

Formatting and lint issues can be fixed with:

```sh
vp check --fix
```

Formatter and linter settings are in the `fmt` and `lint` blocks of the root `vite.config.ts`.

Security scanning can be run locally with:

```sh
bearer scan .
```

Run tests with:

```sh
vp test
vp run -r test-e2e
```

Both require a running Docker daemon to provision Testcontainers.

End-to-end tests run against a server started by Playwright through `packages/web/e2e/server.ts`. It starts PostgreSQL and Mailpit Testcontainers, pushes the schema, and then serves the app on port 3000. In CI, it serves a production build. Locally, it runs the development server. If a server already listens on port 3000 locally, Playwright reuses it instead, and the tests read emails from the Mailpit on port 8025. To iterate quickly, keep `vp dev` running in `packages/web`, and run single specs or `vp exec playwright test --ui` there. The reused server uses your own database and Mailpit services, so tests must not depend on existing data.

### Git

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with no scopes.

#### Branch conventions

| Branch               | Use                                                         | Description                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`                | Trunk branch                                                | Pull requests targeting `dev` use squash merges and their titles become the resulting commit messages. Pull request titles must also follow the Conventional Commits convention |
| `(feat\|fix\|...)/*` | Topic branches                                              | Prefixed by Conventional Commit types                                                                                                                                           |
| `private/*`          | Personal/experimental branches (e.g. backups, scratch work) | Free-form use                                                                                                                                                                   |
