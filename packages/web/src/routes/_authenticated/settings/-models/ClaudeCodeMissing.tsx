import { Trans } from "@lingui/react/macro";
import { TriangleAlertIcon } from "lucide-react";

export function ClaudeCodeMissing() {
  return (
    <div role="status" className="flex items-start gap-2 border-b py-4 text-sm">
      <TriangleAlertIcon
        className="mt-0.5 size-4 shrink-0 text-attention"
        aria-hidden
      />
      <p>
        <Trans>
          Claude Code is not installed on the server, so Anthropic subscriptions
          cannot answer. Install Claude Code, or set{" "}
          <code className="font-mono">CLAUDE_PATH</code> to the{" "}
          <code className="font-mono">claude</code> program, and restart the
          server.
        </Trans>
      </p>
    </div>
  );
}
