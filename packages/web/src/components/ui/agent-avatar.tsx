import { cn } from "cn";

const HUES = [150, 300, 55, 250, 200, 20] as const;

export function agentHue(id: string): number {
  let hash = 0;
  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) | 0;
  }
  return HUES[Math.abs(hash) % HUES.length] ?? HUES[0];
}

export function agentInitials(name: string): string {
  const words = name
    .replace(/^.*:\s*/, "")
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const letters = words.length > 1 ? [words[0], words[1]] : [words[0]];
  return letters
    .map((word) => (word === undefined ? "" : (word[0] ?? "")))
    .join("")
    .toUpperCase();
}

export function AgentAvatar({
  id,
  name,
  className,
}: {
  id: string;
  name: string;
  className?: string | undefined;
}) {
  const hue = agentHue(id);
  return (
    <span
      aria-hidden
      data-slot="agent-avatar"
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold select-none",
        className,
      )}
      style={{
        backgroundColor: `oklch(0.95 0.03 ${String(hue)})`,
        color: `oklch(0.45 0.12 ${String(hue)})`,
      }}
    >
      {agentInitials(name)}
    </span>
  );
}
