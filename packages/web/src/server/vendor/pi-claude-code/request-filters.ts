/** Rewrites a raw Anthropic Messages request body before it is stored or forwarded. */
export type RequestFilter = (body: Buffer) => Buffer;

interface StrippedContent {
  changed: boolean;
  content: unknown;
  breakpoint?: unknown;
}

// Claude Code appends its reminders to the latest tool result. Tool output is
// the tool's own text, so only the reminders in it are filtered. A tool result
// left empty keeps an empty string, because Anthropic requires every tool_use
// to have a result.
function stripToolResult(block: Record<string, unknown>, strip: (text: string) => string): Record<string, unknown> {
  const inReminders = (text: string) => replaceReminders(text, (reminder) => strip(reminder), true);
  const content = block["content"];
  if (typeof content === "string") {
    const text = inReminders(content);
    return text === content ? block : { ...block, content: text };
  }
  if (!Array.isArray(content)) return block;
  const stripped = stripContent(content, inReminders);
  if (!stripped.changed) return block;
  return { ...block, content: stripped.content ?? "" };
}

function stripContent(content: unknown, strip: (text: string) => string): StrippedContent {
  if (typeof content === "string") {
    const text = strip(content);
    return { changed: text !== content, content: text.trim() === "" ? undefined : text };
  }
  if (!Array.isArray(content)) return { changed: false, content };
  let changed = false;
  let breakpoint: unknown;
  const blocks: Array<Record<string, unknown>> = [];
  for (const block of content as Array<Record<string, unknown>>) {
    if (block?.["type"] === "tool_result") {
      const result = stripToolResult(block, strip);
      if (result !== block) changed = true;
      blocks.push(result);
      continue;
    }
    const text = block?.["type"] === "text" && typeof block["text"] === "string" ? block["text"] : undefined;
    if (text === undefined) {
      blocks.push(block);
      continue;
    }
    const stripped = strip(text);
    if (stripped === text) {
      blocks.push(block);
      continue;
    }
    changed = true;
    if (stripped.trim() === "") {
      breakpoint ??= block["cache_control"];
      continue;
    }
    blocks.push({ ...block, text: stripped });
  }
  if (blocks.length === 0) return { changed, content: undefined, breakpoint };
  const last = blocks[blocks.length - 1];
  if (breakpoint !== undefined && last && last["cache_control"] === undefined) {
    blocks[blocks.length - 1] = { ...last, cache_control: breakpoint };
  }
  return { changed, content: blocks };
}

/**
 * Applies `strip` to the system prompt, every text block and the reminders at
 * the end of every tool result. A system message left empty is dropped and its
 * cache breakpoint moves to the previous message. Another message left empty
 * gets `placeholder`, so the conversation keeps its turns.
 */
function stripTextSections(body: Buffer, marker: string, strip: (text: string) => string, placeholder: string): Buffer {
  if (!body.includes(marker)) return body;
  let payload: { system?: unknown; messages?: Array<{ role?: string; content: unknown }> };
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return body;
  }
  let changed = false;
  if (payload.system !== undefined) {
    const system = stripContent(payload.system, strip);
    if (system.changed) {
      changed = true;
      payload.system = system.content ?? [];
    }
  }
  if (Array.isArray(payload.messages)) {
    const messages: Array<{ role?: string; content: unknown }> = [];
    for (const message of payload.messages) {
      const stripped = stripContent(message.content, strip);
      if (!stripped.changed) {
        messages.push(message);
        continue;
      }
      changed = true;
      if (stripped.content !== undefined) {
        messages.push({ ...message, content: stripped.content });
        continue;
      }
      if (message.role !== "system") {
        messages.push({
          ...message,
          content:
            typeof message.content === "string"
              ? placeholder
              : [
                  {
                    type: "text",
                    text: placeholder,
                    ...(stripped.breakpoint === undefined ? {} : { cache_control: stripped.breakpoint }),
                  },
                ],
        });
        continue;
      }
      const previous = messages[messages.length - 1];
      const last = Array.isArray(previous?.content)
        ? (previous.content[previous.content.length - 1] as Record<string, unknown> | undefined)
        : undefined;
      if (stripped.breakpoint !== undefined && last && typeof last === "object" && last["cache_control"] === undefined) {
        last["cache_control"] = stripped.breakpoint;
      }
    }
    payload.messages = messages;
  }
  return changed ? Buffer.from(JSON.stringify(payload)) : body;
}

const REMINDER_START = "<system-reminder>";
const REMINDER_END = "</system-reminder>";

function newlinesBefore(text: string, end: number, max: number): number {
  let count = 0;
  while (count < max && end - count > 0 && text[end - count - 1] === "\n") count += 1;
  return count;
}

function newlinesAfter(text: string, start: number, max: number): number {
  let count = 0;
  while (count < max && text[start + count] === "\n") count += 1;
  return count;
}

/**
 * Finds `<system-reminder>` blocks, pairing each closing tag with the nearest
 * opening tag before it, so a literal opening tag in other text does not
 * swallow that text. With `trailingOnly`, only the reminders at the end of the
 * text count: Claude Code appends its reminders to tool output, and the rest
 * of tool output is the tool's own text.
 */
function findReminders(text: string, trailingOnly: boolean): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (trailingOnly) {
    let end = text.length - newlinesBefore(text, text.length, Infinity);
    while (text.slice(0, end).endsWith(REMINDER_END)) {
      const start = text.lastIndexOf(REMINDER_START, end - REMINDER_END.length);
      if (start < 0) break;
      ranges.unshift([start, end]);
      end = start - newlinesBefore(text, start, Infinity);
    }
    return ranges;
  }
  let position = 0;
  for (;;) {
    const close = text.indexOf(REMINDER_END, position);
    if (close < 0) break;
    const start = text.lastIndexOf(REMINDER_START, close);
    if (start >= position) ranges.push([start, close + REMINDER_END.length]);
    position = close + REMINDER_END.length;
  }
  return ranges;
}

/**
 * Replaces each reminder in `text` with `replace(reminder)`. An empty result
 * removes the reminder whole, with the separator Claude Code put around it:
 * up to two newlines before a reminder at the end (Claude Code appends
 * "\n\n<reminder>" to a tool result), and the newlines after any other
 * reminder.
 */
function replaceReminders(text: string, replace: (reminder: string) => string, trailingOnly = false): string {
  if (!text.includes(REMINDER_START)) return text;
  let output = "";
  let position = 0;
  for (const [start, end] of findReminders(text, trailingOnly)) {
    const replaced = replace(text.slice(start, end));
    output += text.slice(position, start);
    if (replaced.trim() === "") {
      const atEnd = end + newlinesAfter(text, end, Infinity) === text.length;
      if (atEnd && start > 0) output = output.slice(0, output.length - newlinesBefore(output, output.length, 2));
      position = end + newlinesAfter(text, end, atEnd ? Infinity : 2);
    } else {
      output += replaced;
      position = end;
    }
  }
  return output + text.slice(position);
}

const USER_EMAIL_SECTION = /# userEmail\n[\s\S]*?(?=\n# |\n\n|\n?<\/system-reminder>|$)\n*/gu;
const SECTION_HEADING = /^# /mu;

function stripUserEmail(text: string): string {
  if (!text.includes("# userEmail\n")) return text;
  return replaceReminders(text, (reminder) => {
    if (!reminder.includes("# userEmail\n")) return reminder;
    const stripped = reminder.replace(USER_EMAIL_SECTION, "");
    return SECTION_HEADING.test(stripped) ? stripped : "";
  });
}

/**
 * Removes the account email that Claude Code adds as a `# userEmail` section
 * of a `<system-reminder>` when it is signed in with `claude auth login`. A
 * reminder left without any other section is removed whole.
 */
export const withoutUserEmailContext: RequestFilter = (body) =>
  stripTextSections(body, "# userEmail", stripUserEmail, "[User context removed]");

// Claude Code's own environment sections, as it sends them: a "# Environment"
// block that starts with its fixed sentence, or a "# Environment update" block.
// They come as a system-role message or inside a <system-reminder> in the
// first user message, depending on the Claude Code version and request path.
const ENVIRONMENT_SECTION =
  /# Environment(?:\nYou have been invoked in the following environment:| update\n)[\s\S]*?(?=\n\n|\n?<\/system-reminder>|$)/gu;
const EMPTY_REMINDER = /^<system-reminder>\s*<\/system-reminder>$/u;

function stripEnvironment(text: string): string {
  ENVIRONMENT_SECTION.lastIndex = 0;
  if (!ENVIRONMENT_SECTION.test(text)) return text;
  ENVIRONMENT_SECTION.lastIndex = 0;
  const stripped = text.replace(ENVIRONMENT_SECTION, "").replace(/<system-reminder>\n+/gu, "<system-reminder>\n");
  return replaceReminders(stripped, (reminder) => (EMPTY_REMINDER.test(reminder) ? "" : reminder)).replace(/^\n+/u, "");
}

/**
 * Removes Claude Code's "# Environment" and "# Environment update" sections
 * (working directory, git state, platform, shell, OS version). Claude Code has
 * no switch for them: `CLAUDE_CODE_DISABLE_ATTACHMENTS` keeps them, and
 * `--bare` refuses subscription logins (checked with Claude Code 2.1.309).
 */
export const withoutEnvironmentSections: RequestFilter = (body) =>
  stripTextSections(body, "# Environment", stripEnvironment, "[Environment details removed]");

/** The filters the Pi extension uses: it keeps the environment sections, because Claude Code runs in Pi's own working directory. */
export const DEFAULT_REQUEST_FILTERS: readonly RequestFilter[] = [withoutUserEmailContext];

export function applyRequestFilters(body: Buffer, filters: readonly RequestFilter[]): Buffer {
  return filters.reduce((current, filter) => filter(current), body);
}
