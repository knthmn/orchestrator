import type { JsonValue } from "@earendil-works/chord/json";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";

type Skipped = Parameters<ToolExecutionApi["output"]>[1];

type Known = { value: string; key: string };
type Match = { start: number; end: number; key: string };

const HOLD_LIMIT = 4;
const LABEL_START = "[secret ";

type RedactingStream = {
  push(chunk: string | Uint8Array, skipped?: Skipped): void;
  flush(): void;
};

export class Redactor {
  readonly #values = new Map<string, string>();
  #known: Known[] | undefined;

  add(key: string, value: string): void {
    if (value === "" || this.#values.get(value) === key) return;
    this.#values.set(value, key);
    this.#known = undefined;
  }

  remove(value: string): void {
    if (this.#values.delete(value)) this.#known = undefined;
  }

  redact(text: string): string {
    const known = this.#sorted();
    if (known.length === 0 || text === "") return text;
    return replaceMatches(text, findMatches(text, known));
  }

  stream(emit: (text: string, skipped: Skipped) => void): RedactingStream {
    const decoder = new TextDecoder();
    let pending = "";

    const send = (text: string, skipped: Skipped) => {
      if (text !== "" || skipped !== undefined) emit(text, skipped);
    };
    const flush = (skipped?: Skipped) => {
      const text = pending + decoder.decode();
      pending = "";
      send(this.redact(text), skipped);
    };

    return {
      push: (chunk, skipped) => {
        if (skipped !== undefined) flush(skipped);
        const decoded =
          typeof chunk === "string"
            ? decoder.decode() + chunk
            : decoder.decode(chunk, { stream: true });
        const text = pending + decoded;
        const known = this.#sorted();
        const longest = known[0]?.value.length ?? 0;
        if (longest === 0) {
          pending = "";
          send(text, undefined);
          return;
        }
        const matches = findMatches(text, known);
        let cut = Math.max(0, text.length - (longest - 1));
        for (const match of matches) {
          if (match.start >= cut) break;
          if (match.end > cut) {
            const held = text.length - match.start;
            cut = held <= longest * HOLD_LIMIT ? match.start : match.end;
            break;
          }
        }
        if (cut > 0 && cut < text.length && isHighSurrogate(text, cut - 1)) {
          cut--;
        }
        pending = text.slice(cut);
        send(
          replaceMatches(
            text.slice(0, cut),
            matches.filter((match) => match.end <= cut),
          ),
          undefined,
        );
      },
      flush: () => {
        flush();
      },
    };
  }

  json<T extends JsonValue | undefined>(value: T): T {
    if (typeof value === "string") return this.redact(value) as T;
    if (Array.isArray(value)) {
      return value.map((item) => this.json(item)) as T;
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.json(item)]),
      ) as T;
    }
    return value;
  }

  result<TDetails extends JsonValue>(
    result: ToolExecutionResult<TDetails>,
  ): ToolExecutionResult<TDetails> {
    return {
      ...result,
      ...(result.output === undefined
        ? {}
        : {
            output: result.output.map((block) =>
              block.type === "text"
                ? { ...block, text: this.redact(block.text) }
                : block,
            ),
          }),
      ...(result.structuredOutput === undefined
        ? {}
        : { structuredOutput: this.json(result.structuredOutput) }),
      ...(result.details === undefined
        ? {}
        : { details: this.json(result.details) }),
      ...(result.diagnostics === undefined
        ? {}
        : {
            diagnostics: result.diagnostics.map((diagnostic) => ({
              ...diagnostic,
              message: this.redact(diagnostic.message),
            })),
          }),
    };
  }

  tool<T extends ToolRegistration>(
    tool: T,
    before: () => Promise<void> = () => Promise.resolve(),
  ): T {
    return {
      ...tool,
      execute: async (args, api, context) => {
        await before();
        const stream = this.stream((text, skipped) => {
          api.output(text, skipped);
        });
        const wrapped: ToolExecutionApi = {
          ...api,
          output: (chunk, skipped) => {
            stream.push(chunk, skipped);
          },
          outputWindow: undefined,
          retainedOutput: () => {
            stream.flush();
            return api.retainedOutput();
          },
          diagnostic: (diagnostic) => {
            api.diagnostic({
              ...diagnostic,
              message: this.redact(diagnostic.message),
            });
          },
          details: (value, detailsContext) =>
            api.details(this.json(value), detailsContext),
        };
        let result: Awaited<ReturnType<typeof tool.execute>>;
        try {
          result = await tool.execute(args, wrapped, context);
        } catch (error) {
          stream.flush();
          if (!(error instanceof Error)) {
            throw new Error(this.redact(String(error)));
          }
          const redacted = new Error(this.redact(error.message));
          redacted.name = error.name;
          throw redacted;
        }
        stream.flush();
        return result.kind === undefined ? this.result(result) : result;
      },
    };
  }

  #sorted(): Known[] {
    this.#known ??= [...this.#values]
      .map(([value, key]) => ({ value, key }))
      .sort((a, b) => b.value.length - a.value.length);
    return this.#known;
  }
}

function label(key: string): string {
  return `${LABEL_START}${key}]`;
}

export function mayHoldRedactedPart(text: string): boolean {
  return text.includes(LABEL_START.charAt(0));
}

function findMatches(text: string, known: readonly Known[]): Match[] {
  const found: Match[] = [];
  for (const { value, key } of known) {
    let start = text.indexOf(value);
    while (start !== -1) {
      found.push({ start, end: start + value.length, key });
      start = text.indexOf(value, start + 1);
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Match[] = [];
  for (const match of found) {
    const last = merged.at(-1);
    if (last === undefined || match.start >= last.end) {
      merged.push({ ...match });
      continue;
    }
    if (match.end <= last.end) continue;
    last.end = match.end;
    if (!last.key.split(", ").includes(match.key)) {
      last.key = `${last.key}, ${match.key}`;
    }
  }
  return merged;
}

function replaceMatches(text: string, matches: readonly Match[]): string {
  let result = "";
  let offset = 0;
  for (const match of matches) {
    result += text.slice(offset, match.start) + label(match.key);
    offset = match.end;
  }
  return result + text.slice(offset);
}

function isHighSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff;
}
