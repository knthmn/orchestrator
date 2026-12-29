import { Trans, useLingui } from "@lingui/react/macro";
import {
  CircleAlertIcon,
  CircleSlashIcon,
  LoaderCircleIcon,
  SendIcon,
  WrenchIcon,
} from "lucide-react";

import { StateIndicator } from "@/components/page/StateIndicator";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { MessageAttachment } from "@/definitions/attachment.defn";

import { MessageAttachments } from "./Attachments";
import { HighlightedCode } from "./ChatMarkdown";
import type { AssistantPart, ToolCallStatus } from "./chatState";

type ToolPart = Extract<AssistantPart, { type: "tool" }>;

const SUMMARY_KEYS = ["command", "path", "query", "name", "to", "action"];

const SENSITIVE_KEY =
  /value|token|password|passphrase|secret|credential|api_?key/i;

function toolSummary(input: Record<string, unknown>): string {
  for (const key of SUMMARY_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim().split("\n", 1)[0] ?? "";
    }
  }
  return "";
}

function maskSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskSensitive);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) && item !== null && item !== ""
        ? "••••••"
        : maskSensitive(item),
    ]),
  );
}

function StatusIcon({
  status,
  icon,
}: {
  status: ToolCallStatus;
  icon: React.ReactNode;
}) {
  return (
    <TraceIcon>
      {status === "running" ? (
        <LoaderCircleIcon className="animate-spin" />
      ) : status === "failed" ? (
        <CircleAlertIcon />
      ) : status === "stopped" ? (
        <CircleSlashIcon />
      ) : (
        icon
      )}
    </TraceIcon>
  );
}

function traceStatus(status: ToolCallStatus) {
  return status === "running"
    ? "running"
    : status === "failed"
      ? "error"
      : undefined;
}

export function ToolCallView({ part }: { part: ToolPart }) {
  const { t } = useLingui();
  const summary = toolSummary(part.input);
  const name = part.name;
  const title =
    part.status === "running"
      ? t`Running ${name}`
      : part.status === "failed"
        ? t`Failed ${name}`
        : part.status === "stopped"
          ? t`Stopped ${name}`
          : t`Ran ${name}`;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger
        aria-label={summary === "" ? title : `${title} ${summary}`}
        className="w-full border px-2.5 py-1.5"
      >
        <TraceLine className="w-full" status={traceStatus(part.status)}>
          <StatusIcon status={part.status} icon={<WrenchIcon />} />
          <span className="shrink-0 font-mono text-xs text-foreground">
            {name}
          </span>
          <TraceTitle className="flex-1 font-mono text-xs">
            {summary}
          </TraceTitle>
          <span className="ms-auto">
            <StateIndicator
              state={
                part.status === "running"
                  ? "working"
                  : part.status === "failed"
                    ? "failed"
                    : part.status === "done"
                      ? "done"
                      : "quiet"
              }
            >
              {part.status === "running"
                ? t`Running`
                : part.status === "failed"
                  ? t`Failed`
                  : part.status === "done"
                    ? t`Success`
                    : t`Stopped`}
            </StateIndicator>
          </span>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-3">
        <section className="flex flex-col gap-1.5">
          <p className="text-xs font-medium tracking-wide uppercase">
            <Trans>Input</Trans>
          </p>
          <HighlightedCode
            code={JSON.stringify(maskSensitive(part.input), null, 2)}
            language="json"
            size="sm"
            className="max-h-64"
          />
        </section>
        {part.output === undefined ? null : (
          <section className="flex flex-col gap-1.5">
            <p className="text-xs font-medium tracking-wide uppercase">
              {part.status === "failed" ? (
                <Trans>Error</Trans>
              ) : (
                <Trans>Output</Trans>
              )}
            </p>
            <CodeBlock
              size="sm"
              variant={part.status === "failed" ? "destructive" : "default"}
            >
              <CodeBlockContent wrap className="max-h-72">
                {part.output === "" ? t`No output` : part.output}
              </CodeBlockContent>
            </CodeBlock>
          </section>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

export function SentMessageLine({
  recipient,
  recipientLink,
  status,
  error,
  text,
  quoting,
  attachments,
}: {
  recipient: React.ReactNode;
  recipientLink?: React.ReactNode;
  status: "sending" | "sent" | "failed";
  error: string | undefined;
  text: string;
  quoting: string;
  attachments: readonly MessageAttachment[];
}) {
  const toolStatus: ToolCallStatus =
    status === "sending" ? "running" : status === "failed" ? "failed" : "done";
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={traceStatus(toolStatus)}>
          <StatusIcon status={toolStatus} icon={<SendIcon />} />
          <TraceTitle>
            {status === "sending" ? (
              <Trans>Sending a message to {recipient}</Trans>
            ) : status === "failed" ? (
              <Trans>Message to {recipient} not sent</Trans>
            ) : (
              <Trans>Sent a message to {recipient}</Trans>
            )}
          </TraceTitle>
          {quoting === "" ? null : (
            <TraceDescription>
              <Trans>quoting {quoting}</Trans>
            </TraceDescription>
          )}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        {recipientLink === undefined ? null : (
          <p className="text-xs">{recipientLink}</p>
        )}
        {error === undefined || error === "" ? null : (
          <p className="text-destructive">{error}</p>
        )}
        <p className="max-h-80 overflow-y-auto text-sm [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-foreground">
          {text}
        </p>
        <MessageAttachments attachments={attachments} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
