import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg";
import openaiCodex from "@lobehub/icons-static-svg/icons/codex.svg";
import google from "@lobehub/icons-static-svg/icons/gemini.svg";
import githubCopilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg";
import kimi from "@lobehub/icons-static-svg/icons/kimi.svg";
import minimax from "@lobehub/icons-static-svg/icons/minimax.svg";
import openai from "@lobehub/icons-static-svg/icons/openai.svg";
import opencodeGo from "@lobehub/icons-static-svg/icons/opencode.svg";
import qwen from "@lobehub/icons-static-svg/icons/qwen.svg";
import xiaomi from "@lobehub/icons-static-svg/icons/xiaomimimo.svg";
import zai from "@lobehub/icons-static-svg/icons/zai.svg";
import { ServerIcon } from "lucide-react";

import type { ModelSupplier } from "@/definitions/modelConnection.defn";

const icons = {
  anthropic,
  openai,
  openaiCodex,
  google,
  githubCopilot,
  kimi,
  minimax,
  zai,
  qwen,
  opencodeGo,
  xiaomi,
};
export function ProviderIcon({ supplier }: { supplier: ModelSupplier }) {
  if (supplier === "endpoint")
    return <ServerIcon aria-hidden className="size-4 shrink-0" />;
  return (
    <span
      aria-hidden
      className="size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat"
      style={{ maskImage: `url("${icons[supplier]}")` }}
    />
  );
}
