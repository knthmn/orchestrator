import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { type LinkProps, useMatchRoute } from "@tanstack/react-router";
import {
  BookOpenIcon,
  BrainIcon,
  CalendarClockIcon,
  ChartNoAxesCombinedIcon,
  InboxIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  NetworkIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";

type To = NonNullable<LinkProps["to"]>;

export interface FramePage {
  to: To;
  activeFor: To;
  label: MessageDescriptor;
  icon: LucideIcon;
}

export const mainPages: FramePage[] = [
  {
    to: "/agents",
    activeFor: "/agents",
    label: msg`Agents`,
    icon: UsersIcon,
  },
  {
    to: "/scopes",
    activeFor: "/scopes",
    label: msg`Scopes`,
    icon: NetworkIcon,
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
  {
    to: "/monitoring/system",
    activeFor: "/monitoring",
    label: msg`Monitoring`,
    icon: ChartNoAxesCombinedIcon,
  },
];

export const settingsPage: FramePage = {
  to: "/settings/models",
  activeFor: "/settings",
  label: msg`Settings`,
  icon: SettingsIcon,
};

export function useIsPageActive() {
  const matchRoute = useMatchRoute();
  return (page: FramePage) =>
    matchRoute({ to: page.activeFor, fuzzy: true }) !== false;
}
