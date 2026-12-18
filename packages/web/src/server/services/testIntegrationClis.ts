import { ok } from "neverthrow";

import type { IntegrationClis } from "./IntegrationCliService";

export const readyIntegrationClis: IntegrationClis = {
  start: () => Promise.resolve(),
  ready: () => Promise.resolve(ok(undefined)),
};
