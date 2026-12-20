import { createFileRoute, redirect } from "@tanstack/react-router";
import * as z from "zod";

import { scopeFilterSearch } from "@/components/page/listSearch";

export const Route = createFileRoute("/_authenticated/inbox")({
  validateSearch: z.object({ scope: scopeFilterSearch }),
  beforeLoad: ({ search }) => {
    return redirect({
      to: "/agents",
      search: {
        states: ["attention"],
        ...(search.scope === undefined ? {} : { scope: search.scope }),
      },
      replace: true,
    });
  },
});
