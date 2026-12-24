import { err, ok, type Result } from "neverthrow";

import {
  GMAIL_READ_SCOPE,
  GMAIL_TOOLS,
  type GmailToolName,
  googleScope,
  shortGoogleScope,
} from "@/definitions/google/google";
import type { Cradle } from "@/server/cradle";
import {
  GMAIL_API,
  type GmailCall,
  type GmailFailure,
  gmailLabel,
  gmailRead,
  gmailResponse,
  gmailSearch,
  gmailSend,
  type GmailSendInput,
} from "@/server/integrations/gmail";
import { OAUTH_KIND } from "@/server/integrations/oauthKind";
import { gmailRefs } from "@/server/services/GmailInboundService";
import { publicFetch } from "@/server/triggers/hosts";

import { chooseConnection } from "./connectionChoice";

type Deps = Pick<Cradle, "agents" | "integrations" | "oauth" | "logger">;

export type GmailToolInput = { connection?: string | undefined } & Record<
  string,
  unknown
>;

type Connection = {
  id: string;
  name: string;
  email: string;
  owner: string;
  requested: string[];
  granted: string[];
  reconnectRequired: boolean;
};

async function googleConnections(
  deps: Pick<Deps, "integrations" | "oauth">,
  agent: { id: string; scopeId: string },
): Promise<Connection[]> {
  const connections = await deps.integrations.eligibleConnections(
    agent,
    OAUTH_KIND,
    "native",
  );
  if (connections.length === 0) return [];
  const accounts = await deps.oauth.accounts(connections.map((row) => row.id));
  return connections.flatMap((row) => {
    const account = accounts.get(row.id);
    return account?.provider === "google"
      ? [
          {
            id: row.id,
            name: row.name,
            email: account.accountLabel,
            owner: account.owner.name,
            requested: account.requestedScopes,
            granted: account.grantedScopes,
            reconnectRequired: account.reconnectRequiredAt !== null,
          },
        ]
      : [];
  });
}

function permissionName(scope: string): string {
  const tool = GMAIL_TOOLS.find((item) => item.scope === scope);
  return `Gmail: ${tool?.permission ?? googleScope(scope).description}`;
}

function scopeProblem(connection: Connection, scope: string) {
  if (!connection.requested.includes(scope))
    return `The Google app does not request ${permissionName(scope)}. Add it in Settings > Integrations > OAuth apps, then reconnect ${connection.email}.`;
  return `${connection.email} has not granted ${permissionName(scope)} (${shortGoogleScope(scope)}). Ask ${connection.owner} to reconnect it in Settings > Integrations and allow it.`;
}

function failureText(connection: Connection, scope: string) {
  return (failure: GmailFailure) => {
    switch (failure.type) {
      case "unauthorized":
        return "Gmail rejected the access token. Try again.";
      case "insufficient_scope":
        return scopeProblem(connection, scope);
      case "unavailable":
        return `Gmail is unavailable (${String(failure.status)}). Try again later.`;
      case "invalid":
        return failure.message;
    }
  };
}

function needsScopes(name: GmailToolName, input: GmailToolInput): string[] {
  const own = GMAIL_TOOLS.find((tool) => tool.name === name)?.scope ?? "";
  return name === "gmail_send" &&
    typeof input["replyToMessageId"] === "string" &&
    own !== GMAIL_READ_SCOPE
    ? [own, GMAIL_READ_SCOPE]
    : [own];
}

export async function runGmailTool(
  deps: Deps,
  agent: { id: string; scopeId: string; archivedAt: Date | null },
  name: GmailToolName,
  input: GmailToolInput,
): Promise<Result<unknown, string>> {
  const logged: { integrationId?: string } = {};
  const audit = (outcome: "allowed" | "denied" | "failed" | "succeeded") => {
    deps.logger.info(
      {
        actorId: agent.id,
        scopeId: agent.scopeId,
        integrationId: logged.integrationId,
        operation: name,
        kind: "google",
        mode: "native",
        outcome,
      },
      "Integration native tool request",
    );
  };
  if (agent.archivedAt !== null) {
    audit("denied");
    return err("Archived agents cannot use integrations.");
  }
  const { connection: requested, ...toolInput } = input;
  const chosen = chooseConnection(
    await googleConnections(deps, agent),
    requested,
    "Google account",
  );
  if (chosen.isErr()) {
    audit("denied");
    return err(chosen.error);
  }
  const connection = chosen.value;
  logged.integrationId = connection.id;
  if (connection.reconnectRequired) {
    audit("denied");
    return err(
      "The account needs to be reconnected in Settings > Integrations.",
    );
  }
  const scopes = needsScopes(name, input);
  const missing = scopes.find((scope) => !connection.granted.includes(scope));
  if (missing !== undefined) {
    audit("denied");
    return err(scopeProblem(connection, missing));
  }
  audit("allowed");
  const fetch = deps.integrations.fetch ?? publicFetch;
  let rejected: string | undefined;
  let checked = false;
  let denied = scopes[0] ?? "";
  const call: GmailCall = async (method, path, body) => {
    for (let attempt = 0; ; attempt += 1) {
      const token = await deps.oauth.accessToken(connection.id, rejected);
      if (token.isErr())
        return err({ type: "invalid", message: token.error } as const);
      if (!checked) {
        const again = await googleConnections(deps, agent);
        if (!again.some((row) => row.id === connection.id))
          return err({
            type: "invalid",
            message: "Your access to this connection changed. Try again.",
          } as const);
        checked = true;
      }
      const response = await fetch(`${GMAIL_API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token.value.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await gmailResponse(response);
      if (
        result.isErr() &&
        result.error.type === "insufficient_scope" &&
        name === "gmail_send" &&
        method === "GET"
      )
        denied = GMAIL_READ_SCOPE;
      if (
        result.isErr() &&
        result.error.type === "unauthorized" &&
        attempt === 0
      ) {
        rejected = token.value.token;
        continue;
      }
      return result;
    }
  };
  const result = await (async () => {
    switch (name) {
      case "gmail_search":
        return gmailSearch(call, toolInput);
      case "gmail_read":
        return gmailRead(call, toolInput);
      case "gmail_send":
        return gmailSend(call, toolInput as unknown as GmailSendInput);
      case "gmail_label":
        return gmailLabel(call, toolInput);
    }
  })();
  if (result.isErr()) {
    audit("failed");
    return err(failureText(connection, denied)(result.error));
  }
  audit("succeeded");
  if (name === "gmail_send") {
    const threadId = (result.value as { threadId?: unknown }).threadId;
    if (typeof threadId === "string" && threadId !== "") {
      const ref = gmailRefs(connection.id).thread(threadId);
      const owned = await deps.integrations.ownGmailThread(
        connection.id,
        ref,
        agent.id,
      );
      return ok({
        account: connection.email,
        ...(result.value as object),
        ...(owned ? { owned: ref } : {}),
      });
    }
  }
  return ok({ account: connection.email, ...(result.value as object) });
}
