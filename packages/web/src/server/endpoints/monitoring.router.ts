import {
  MonitoringDto,
  MonitoringPlansDto,
  MonitoringPlansQuery,
  MonitoringQuery,
} from "@/definitions/monitoring.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

export const monitoringRouter = {
  read: authenticatedProcedure
    .errors({
      INVALID_METRIC_QUERY: { status: 400 },
      SCOPE_NOT_FOUND: { status: 404 },
      AGENT_NOT_FOUND: { status: 404 },
    })
    .input(MonitoringQuery)
    .output(MonitoringDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.monitoring.read(input), errors),
    ),
  plans: authenticatedProcedure
    .errors({ INVALID_METRIC_QUERY: { status: 400 } })
    .input(MonitoringPlansQuery)
    .output(MonitoringPlansDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.monitoring.plans(input), errors),
    ),
};
