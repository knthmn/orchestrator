import * as z from "zod";

import { IntegrationDto } from "@/definitions/integration.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { sharedEnv } from "@/shared-env";

export const integrationsRouter = {
  list: authenticatedProcedure
    .output(z.object({ integrations: z.array(IntegrationDto) }))
    .handler(async ({ context }) => ({
      integrations: await context.cradle.integrations.list(sharedEnv.ORIGIN),
    })),
};
