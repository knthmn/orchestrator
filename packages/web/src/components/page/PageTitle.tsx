import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useEffect } from "react";

import { type RouteCrumb, useRouteCrumbs } from "./Breadcrumbs";

export function withAppName(i18n: I18n, title: string | undefined): string {
  const app = i18n._(msg`Agent Orchestrator`);
  return title === undefined ? app : `${title} | ${app}`;
}

export function crumbsTitle(
  crumbs: Pick<RouteCrumb, "label" | "fallback" | "record">[],
): string | undefined {
  const current = crumbs.at(-1);
  if (current === undefined) return undefined;
  const parent = crumbs
    .slice(0, -1)
    .reverse()
    .find((crumb) => !crumb.record);
  return [current, parent]
    .flatMap((crumb) =>
      crumb === undefined ? [] : [crumb.label ?? crumb.fallback],
    )
    .join(" - ");
}

export function RouteTitle() {
  const { i18n } = useLingui();
  const title = withAppName(i18n, crumbsTitle(useRouteCrumbs()));
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(
    () => () => {
      document.title = withAppName(i18n, undefined);
    },
    [i18n],
  );
  return null;
}
