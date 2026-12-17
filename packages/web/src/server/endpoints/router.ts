import * as z from "zod";

import { agentsRouter } from "@/server/endpoints/agents.router";
import { agentSessionsRouter } from "@/server/endpoints/agentSessions.router";
import { attachmentsRouter } from "@/server/endpoints/attachments.router";
import { desksRouter } from "@/server/endpoints/desks.router";
import { integrationsRouter } from "@/server/endpoints/integrations.router";
import { memoryRouter } from "@/server/endpoints/memory.router";
import { messagesRouter } from "@/server/endpoints/messages.router";
import { modelConnectionsRouter } from "@/server/endpoints/modelConnections.router";
import { modelPoolsRouter } from "@/server/endpoints/modelPools.router";
import { monitoringRouter } from "@/server/endpoints/monitoring.router";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import {
  authenticatedProcedure,
  commonProcedure,
} from "@/server/endpoints/procedure";
import { scopesRouter } from "@/server/endpoints/scopes.router";
import { secretsRouter } from "@/server/endpoints/secrets.router";
import { skillsRouter } from "@/server/endpoints/skills.router";
import { triggersRouter } from "@/server/endpoints/triggers.router";

export const appRouter = {
  ping: commonProcedure.handler(() => "pong"),
  self: authenticatedProcedure
    .output(
      z.object({
        id: z.string(),
        name: z.string(),
        email: z.email(),
      }),
    )
    .handler(({ context }) => context.user),
  modelConnections: modelConnectionsRouter,
  modelPools: modelPoolsRouter,
  agentSessions: agentSessionsRouter,
  desks: desksRouter,
  attachments: attachmentsRouter,
  scopes: scopesRouter,
  agents: agentsRouter,
  messages: messagesRouter,
  monitoring: monitoringRouter,
  memory: memoryRouter,
  skills: skillsRouter,
  secrets: secretsRouter,
  triggers: triggersRouter,
  integrations: integrationsRouter,
  oauth: oauthRouter,
};
