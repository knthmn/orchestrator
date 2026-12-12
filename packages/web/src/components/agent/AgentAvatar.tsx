import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  BotIcon,
  CalendarClockIcon,
  ChartLineIcon,
  CompassIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  GitMergeIcon,
  GraduationCapIcon,
  HammerIcon,
  HandHelpingIcon,
  LanguagesIcon,
  LibraryIcon,
  LifeBuoyIcon,
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  MegaphoneIcon,
  NetworkIcon,
  PaletteIcon,
  PenLineIcon,
  RadarIcon,
  ScanSearchIcon,
  ServerIcon,
  ShieldIcon,
  TelescopeIcon,
  WalletIcon,
  WrenchIcon,
} from "lucide-react";

import type { AgentIcon } from "@/definitions/agent.defn";
import type { ScopeColor } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

const AGENT_ICON_COMPONENTS: Record<AgentIcon, LucideIcon> = {
  lead: CompassIcon,
  coordinate: NetworkIcon,
  plan: ListTodoIcon,
  build: HammerIcon,
  fix: WrenchIcon,
  review: ScanSearchIcon,
  test: FlaskConicalIcon,
  integrate: GitMergeIcon,
  operate: ServerIcon,
  monitor: RadarIcon,
  secure: ShieldIcon,
  research: TelescopeIcon,
  analyze: ChartLineIcon,
  advise: LightbulbIcon,
  design: PaletteIcon,
  write: PenLineIcon,
  translate: LanguagesIcon,
  support: LifeBuoyIcon,
  assist: HandHelpingIcon,
  schedule: CalendarClockIcon,
  communicate: MegaphoneIcon,
  data: DatabaseIcon,
  finance: WalletIcon,
  teach: GraduationCapIcon,
  curate: LibraryIcon,
  general: BotIcon,
};

const SCOPE_TINTS: Record<ScopeColor, string> = {
  gray: "bg-tint-gray-soft text-tint-gray",
  violet: "bg-tint-violet-soft text-tint-violet",
  pink: "bg-tint-pink-soft text-tint-pink",
  teal: "bg-tint-teal-soft text-tint-teal",
  olive: "bg-tint-olive-soft text-tint-olive",
  sand: "bg-tint-sand-soft text-tint-sand",
};

const SIZES = {
  20: "size-5 [&_svg]:size-3",
  24: "size-6 [&_svg]:size-3.5",
  32: "size-8 [&_svg]:size-4.5",
  40: "size-10 [&_svg]:size-5.5",
} as const;

export function AgentAvatar({
  icon,
  color,
  size = 24,
  className,
}: {
  icon: AgentIcon | undefined;
  color: ScopeColor | undefined;
  size?: keyof typeof SIZES | undefined;
  className?: string | undefined;
}) {
  const Icon = AGENT_ICON_COMPONENTS[icon ?? "general"];
  return (
    <span
      data-slot="agent-avatar"
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md",
        SIZES[size],
        SCOPE_TINTS[color ?? "gray"],
        className,
      )}
    >
      <Icon strokeWidth={1.75} />
    </span>
  );
}

function useAgentAvatar(): (agentId: string) => {
  icon: AgentIcon | undefined;
  color: ScopeColor | undefined;
} {
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  return (agentId) => {
    const agent = agents.data?.agents.find((item) => item.id === agentId);
    const scope = scopes.data?.scopes.find(
      (item) => item.id === agent?.scopeId,
    );
    return { icon: agent?.icon, color: scope?.color };
  };
}

export function AgentAvatarById({
  agentId,
  size,
  className,
}: {
  agentId: string;
  size?: keyof typeof SIZES | undefined;
  className?: string | undefined;
}) {
  const look = useAgentAvatar()(agentId);
  return (
    <AgentAvatar
      icon={look.icon}
      color={look.color}
      size={size}
      className={className}
    />
  );
}
