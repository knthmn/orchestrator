import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  createProvider,
  type Api,
  type Model,
  type OAuthAuth,
  type Provider,
  type SimpleStreamOptions,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { inheritedEnvironment, type ClaudeCodeHints } from "./claude-cli.ts";
import { API_ID, CLAUDE_CODE_MODELS, type ClaudeCatalogRoute } from "./model-catalog.ts";
import { withoutEnvironmentSections, withoutUserEmailContext, type RequestFilter } from "./request-filters.ts";
import { streamClaudeCode } from "./stream.ts";

export interface ClaudeCodeProviderOptions {
  id: string;
  name: string;
  /** Claude Code executable, as a name on PATH or a path. Defaults to "claude". */
  command?: string | undefined;
  /** Claude Code's config folder (CLAUDE_CONFIG_DIR), so `~/.claude` is not used. */
  configDir: string;
  catalog?: { models: Model<Api>[]; routes: Record<string, ClaudeCatalogRoute> } | undefined;
  /** Working directory of Claude Code, which it reports to the model. Created with mode 0700. Defaults to `<configDir>/workspace`. */
  cwd?: string | undefined;
  /** Environment that Claude Code inherits. Defaults to `inheritedEnvironment()`, which leaves out server secrets. */
  baseEnv?: Record<string, string | undefined> | undefined;
  /** Defaults to removing the userEmail and environment sections. */
  requestFilters?: readonly RequestFilter[] | undefined;
  /** Whether a turn billed to usage credits may succeed. Defaults to false. */
  allowUsageCredits?: boolean | undefined;
  hints?: ClaudeCodeHints | undefined;
}

/** Anthropic's subscription sign-in from pi-ai, without its API-key method. */
export function anthropicSubscriptionOAuth(): OAuthAuth {
  const oauth = anthropicProvider().auth.oauth;
  if (oauth === undefined) throw new Error("pi-ai's Anthropic provider has no sign-in");
  return oauth;
}

/**
 * A pi-ai provider that sends each request through Claude Code, signed in
 * with the OAuth access token that pi-ai resolves for the request. Claude Code
 * gets the token in CLAUDE_CODE_OAUTH_TOKEN and never stores it.
 */
export function claudeCodeProvider(options: ClaudeCodeProviderOptions): Provider<typeof API_ID> {
  const cwd = options.cwd ?? join(options.configDir, "workspace");
  const baseEnv = options.baseEnv ?? inheritedEnvironment();
  const requestFilters = options.requestFilters ?? [withoutUserEmailContext, withoutEnvironmentSections];

  const stream = (model: Model<any>, context: TranscriptContext, streamOptions?: SimpleStreamOptions) => {
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    return streamClaudeCode(model, context, streamOptions, {
      cwd,
      routes: options.catalog?.routes,
      baseEnv,
      env: {
        CLAUDE_CODE_OAUTH_TOKEN: streamOptions?.apiKey,
        PI_CLAUDE_CODE_CONFIG_DIR: options.configDir,
        PI_CLAUDE_CODE_COMMAND: options.command,
      },
      requestFilters,
      allowUsageCredits: options.allowUsageCredits ?? false,
      hints: options.hints,
    });
  };

  const models = options.catalog?.models ?? CLAUDE_CODE_MODELS;
  if (!models.every((model): model is Model<typeof API_ID> => model.api === API_ID && model.compat === undefined)) {
    throw new Error("Invalid Claude Code model API.");
  }

  return createProvider<typeof API_ID>({
    id: options.id,
    name: options.name,
    auth: { oauth: anthropicSubscriptionOAuth() },
    models: models.map((model) => ({ ...model, provider: options.id })),
    api: { stream, streamSimple: stream },
  });
}
