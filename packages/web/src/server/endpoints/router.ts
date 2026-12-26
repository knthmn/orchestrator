import * as z from "zod";

import { agentsRouter } from "@/server/endpoints/agents.router";
import { agentSessionsRouter } from "@/server/endpoints/agentSessions.router";
import { attachmentsRouter } from "@/server/endpoints/attachments.router";
import { desksRouter } from "@/server/endpoints/desks.router";
import { integrationsRouter } from "@/server/endpoints/integrations.router";
import { modelConnectionsRouter } from "@/server/endpoints/modelConnections.router";
import { modelPoolsRouter } from "@/server/endpoints/modelPools.router";
import { monitoringRouter } from "@/server/endpoints/monitoring.router";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import {
  authenticatedProcedure,
  commonProcedure,
} from "@/server/endpoints/procedure";
import { remindersRouter } from "@/server/endpoints/reminders.router";
import { scopesRouter } from "@/server/endpoints/scopes.router";
import { secretsRouter } from "@/server/endpoints/secrets.router";
import { skillsRouter } from "@/server/endpoints/skills.router";
import { triggersRouter } from "@/server/endpoints/triggers.router";
import { webhookProposalsRouter } from "@/server/endpoints/webhookProposals.router";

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
  monitoring: monitoringRouter,
  skills: skillsRouter,
  secrets: secretsRouter,
  triggers: triggersRouter,
  webhookProposals: webhookProposalsRouter,
  reminders: remindersRouter,
  integrations: integrationsRouter,
  oauth: oauthRouter,
};
