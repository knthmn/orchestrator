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

### Configuration and features

Configuration, sign-up, model providers and every feature are documented in [`docs/en`](docs/en/index.md). Agents read the same pages read-only at `/docs`.

## Development

### Documentation

Write the documentation in `docs/en`:

- One Markdown page per topic. Folders are groups.
- YAML front matter with `title`, `description` (what the page covers and when to read it) and an optional `order`.
- Inline relative links between pages, such as `[Skills](../features/skills.md)`. Reference-style links are not checked.
- List every page in `index.md`.
- Give a setting that can be changed with its default.

The server bundles the pages into its build. At startup, it replaces the contents of `$DATA_DIR/docs` with them and mounts that folder read-only at `/docs` in every agent machine. The title, path and description of each page form the docs map in the agents' system prompt. Unit tests fail on invalid front matter, a broken relative link, or a page missing from `index.md`.

### User interface

New pages and components follow the [UI guidelines](docs/ui-guidelines.md): style, tokens and shared components. The general UI rules are in the organization skill `ui-guidelines`.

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

Suppress a false positive with an inline `// bearer:disable <rule_id>` comment above the finding, with a comment that gives the reason. CI rejects Bearer ignore files.

Run tests with:

```sh
vp test
vp run -r test-e2e
```

Both start PostgreSQL and Mailpit with Testcontainers, which requires a running Docker daemon. To use existing services instead, for example in an agent VM or without Docker, set these variables:

| Variable            | Description                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL` | PostgreSQL URL, with the user and password of a role that may create databases, for example `postgres://localhost:5432/my_test`. Tests start no PostgreSQL container. |
| `TEST_MAILPIT_URL`  | Mailpit web URL, for example `http://localhost:8025`. End-to-end tests send email over SMTP to port 1025 on the same host and start no Mailpit container.             |

The database name in `TEST_DATABASE_URL` (default `test`) is the base name of the run. It may contain only lowercase letters, digits and underscores, up to 40 characters, and must not be `postgres`, `template0` or `template1`. Unit tests create `<name>` as a template and `<name>_<random>` for each test file. End-to-end tests create `<name>_e2e`. The tests drop existing databases with these names at start, and drop their databases at the end. Runs at the same time on one server must use different base names, for example one per agent. The server also needs a `postgres` database for administration. A killed run can leave databases behind. Drop them by hand, with `my_test` as the base name:

```sh
ADMIN_URL="${TEST_DATABASE_URL%/*}/postgres"
psql "$ADMIN_URL" -Atc "select format('drop database %I with (force);', datname) from pg_database where datname ~ '^my_test(_e2e|_[0-9a-f]{16})?$'" | psql "$ADMIN_URL"
```

End-to-end tests run against a server started by Playwright through `packages/web/e2e/server.ts`. It starts PostgreSQL and Mailpit (or uses the services given by the variables above), pushes the schema, and then serves the app on port 3000. In CI, it serves a production build. Locally, it runs the development server. If a server already listens on port 3000 locally, Playwright reuses it instead, and the tests read emails from the Mailpit on port 8025. To iterate quickly, keep `vp dev` running in `packages/web`, and run single specs or `vp exec playwright test --ui` there. The reused server uses your own database and Mailpit services, so tests must not depend on existing data.

Tests never boot an agent machine, except an opt-in integration test. After `vp run machine:build`, run it from `packages/web`:

```sh
MACHINE_IT=1 vp test run src/server/machines/machine.integration.test.ts
```

### Git

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with no scopes.

#### Branch conventions

| Branch               | Use                                                         | Description                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`                | Trunk branch                                                | Pull requests targeting `dev` use squash merges and their titles become the resulting commit messages. Pull request titles must also follow the Conventional Commits convention |
| `(feat\|fix\|...)/*` | Topic branches                                              | Prefixed by Conventional Commit types                                                                                                                                           |
| `private/*`          | Personal/experimental branches (e.g. backups, scratch work) | Free-form use                                                                                                                                                                   |
