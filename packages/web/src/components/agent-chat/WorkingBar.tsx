import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect, useState } from "react";

import { pageWidth } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { formatDuration } from "@/lib/duration";

import { stringInput, type WorkingActivity } from "./workingActivity";

export type WorkingSubagent = { conversationId: number; name: string };

function Elapsed({ since }: { since: string | undefined }) {
  const { i18n } = useLingui();
  const [started] = useState(() => since ?? new Date().toISOString());
  const elapsed = useElapsed(started);
  if (elapsed === undefined) return null;
  return (
    <span aria-hidden="true" className="tabular-nums">
      , {formatDuration(i18n.locale, elapsed)}
    </span>
  );
}

function useElapsed(since: string | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [since]);
  return since === undefined
    ? undefined
    : Math.max(0, now - new Date(since).getTime());
}

function ActivityText({ activity }: { activity: WorkingActivity }) {
  const { t } = useLingui();
  switch (activity.type) {
    case "waiting":
      return t`Waiting for subagents`;
    case "thinking":
      return t`Thinking`;
    case "writing":
      return t`Writing an answer`;
    case "tool":
      return <ToolText name={activity.name} input={activity.input} />;
  }
}

function ToolText({
  name,
  input,
}: {
  name: string;
  input: Record<string, unknown>;
}) {
  const { t } = useLingui();
  const arg = (key: string) => stringInput(input, key);
  const command = arg("command");
  const path = arg("path");
  const to = arg("to");
  const page = arg("page") ?? arg("discussion");
  const query = arg("query");
  const title = arg("title");
  const repo = arg("repo");
  const number = arg("number");
  const pr =
    repo === undefined || number === undefined
      ? undefined
      : `${repo}#${number}`;
  const subagent = arg("name");
  switch (name) {
    case "bash":
      return command === undefined
        ? t`Running a command`
        : t`Running ${command}`;
    case "read":
      return path === undefined ? t`Reading a file` : t`Reading ${path}`;
    case "write":
      return path === undefined ? t`Writing a file` : t`Writing ${path}`;
    case "edit":
      return path === undefined ? t`Editing a file` : t`Editing ${path}`;
    case "send_message":
      return to === undefined
        ? t`Sending a message`
        : t`Sending a message to ${to}`;
    case "subagent":
      return subagent === undefined
        ? t`Running subagents`
        : t`Working with subagent ${subagent}`;
    case "memory_search":
      return query === undefined
        ? t`Searching memory`
        : t`Searching memory for ${query}`;
    case "notion_comment":
      return page === undefined
        ? t`Commenting on Notion`
        : t`Commenting on Notion page ${page}`;
    case "notion_search":
      return query === undefined
        ? t`Searching Notion`
        : t`Searching Notion for ${query}`;
    case "notion_read_page":
      return page === undefined
        ? t`Reading a Notion page`
        : t`Reading Notion page ${page}`;
    case "notion_update_page":
      return page === undefined
        ? t`Updating a Notion page`
        : t`Updating Notion page ${page}`;
    case "notion_create_page":
      return title === undefined
        ? t`Creating a Notion page`
        : t`Creating Notion page ${title}`;
    case "github_review":
      return pr === undefined
        ? t`Reviewing a pull request on GitHub`
        : t`Reviewing pull request ${pr} on GitHub`;
    case "github_comment":
      return pr === undefined
        ? t`Commenting on GitHub`
        : t`Commenting on ${pr} on GitHub`;
    case "github_create_pull_request":
      return repo === undefined
        ? t`Opening a pull request on GitHub`
        : t`Opening a pull request in ${repo} on GitHub`;
    default:
      return t`Calling ${name}`;
  }
}

export function WorkingBar({
  activity,
  subagents,
}: {
  activity: WorkingActivity;
  subagents: readonly WorkingSubagent[];
}) {
  const { t } = useLingui();
  const activityKey = JSON.stringify(
    activity.type === "tool" ? [activity.name, activity.input] : activity.type,
  );
  const [firstKey] = useState(activityKey);
  const shown = subagents.slice(0, 2);
  const more = subagents.length - shown.length;
  const count = subagents.length;
  return (
    <div className={pageWidth}>
      <div
        role="status"
        aria-label={t`Agent activity`}
        className="flex min-w-0 items-center gap-2 border-t py-2 text-sm text-muted-foreground"
      >
        <StateIndicator state="working">
          <Trans>Working</Trans>
        </StateIndicator>
        <span className="min-w-0 truncate">
          <ActivityText activity={activity} />
          {activity.type === "waiting" ? null : (
            <Elapsed
              key={activityKey}
              since={activityKey === firstKey ? activity.since : undefined}
            />
          )}
        </span>
        {count === 0 ? null : <span aria-hidden="true">·</span>}
        {count === 0 ? null : (
          <span className="shrink-0 whitespace-nowrap">
            <Plural value={count} one="# subagent" other="# subagents" />
            <span className="hidden @min-[56rem]/workspace:inline">
              {": "}
              {shown.map((subagent, index) => (
                <Fragment key={subagent.conversationId}>
                  {index === 0 ? null : ", "}
                  <Link
                    to="."
                    search={(previous) => ({
                      ...previous,
                      subagent: subagent.conversationId,
                    })}
                    className="text-foreground underline-offset-4 hover:underline"
                  >
                    {subagent.name}
                  </Link>
                </Fragment>
              ))}
              {more > 0 ? (
                <>
                  {" "}
                  <Trans>and {more} more</Trans>
                </>
              ) : null}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
