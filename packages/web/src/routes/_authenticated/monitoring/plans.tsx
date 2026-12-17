import { createFileRoute } from "@tanstack/react-router";

import { PlansTab } from "../-monitoring/PlansTab";

export const Route = createFileRoute("/_authenticated/monitoring/plans")({
  component: PlansTab,
});
