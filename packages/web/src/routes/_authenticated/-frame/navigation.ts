import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { type LinkProps, useMatchRoute } from "@tanstack/react-router";
import {
  BookOpenIcon,
  BrainIcon,
  CalendarClockIcon,
  InboxIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";

import { orpc } from "@/lib/orpc";

type To = NonNullable<LinkProps["to"]>;

interface FrameSubpage {
  to: To;
  label: MessageDescriptor;
}

export interface FramePage {
  to: To;
  activeFor: To;
  label: MessageDescriptor;
  icon: LucideIcon;
  subpages?: FrameSubpage[];
}

export const mainPages: FramePage[] = [
  {
    to: "/dashboard",
    activeFor: "/dashboard",
    label: msg`Dashboard`,
    icon: LayoutDashboardIcon,
  },
  {
    to: "/agents/default",
    activeFor: "/agents/default",
    label: msg`Default agent`,
    icon: MessageSquareIcon,
  },
  {
    to: "/agents",
    activeFor: "/agents",
    label: msg`Agents`,
    icon: UsersIcon,
  },
  {
    to: "/inbox",
    activeFor: "/inbox",
    label: msg`Inbox`,
    icon: MessageCircleQuestionIcon,
  },
  {
    to: "/messages",
    activeFor: "/messages",
    label: msg`Messages`,
    icon: InboxIcon,
  },
  {
    to: "/skills",
    activeFor: "/skills",
    label: msg`Skills`,
    icon: BookOpenIcon,
  },
  {
    to: "/memory",
    activeFor: "/memory",
    label: msg`Memory`,
    icon: BrainIcon,
  },
  {
    to: "/triggers",
    activeFor: "/triggers",
    label: msg`Triggers`,
    icon: CalendarClockIcon,
  },
];

export const settingsPage: FramePage = {
  to: "/settings/models",
  activeFor: "/settings",
  label: msg`Settings`,
  icon: SettingsIcon,
  subpages: [
    { to: "/settings/models", label: msg`Model providers` },
    { to: "/settings/integrations", label: msg`Integrations` },
    { to: "/settings/scopes", label: msg`Scopes` },
    { to: "/settings/secrets", label: msg`Secrets` },
  ],
};

export const allPages = [...mainPages, settingsPage];

export function useIsPageActive() {
  const matchRoute = useMatchRoute();
  return (page: FramePage) =>
    matchRoute({ to: page.activeFor, fuzzy: true }) !== false &&
    !(
      page.activeFor === "/agents" &&
      matchRoute({ to: "/agents/default" }) !== false
    );
}

export function useIsSubpageActive() {
  const matchRoute = useMatchRoute();
  return (subpage: FrameSubpage) =>
    matchRoute({ to: subpage.to, fuzzy: true }) !== false;
}

export function useCurrentSection() {
  const isPageActive = useIsPageActive();
  return allPages.find(
    (page) => page.subpages !== undefined && isPageActive(page),
  );
}

export function usePageLabel() {
  const { t } = useLingui();
  const defaultAgent = useQuery(orpc.agents.rootDefault.queryOptions());
  return (page: FramePage) =>
    page.to === "/agents/default" && defaultAgent.data !== undefined
      ? defaultAgent.data.name
      : t(page.label);
}
