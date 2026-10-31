import * as z from "zod";

import { modelConnectionsRouter } from "@/server/endpoints/modelConnections.router";
import {
  authenticatedProcedure,
  commonProcedure,
} from "@/server/endpoints/procedure";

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
};
