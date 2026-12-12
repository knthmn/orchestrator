import { Trans, useLingui } from "@lingui/react/macro";
import { XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  AGENT_TAG_LIMIT,
  AGENT_TAG_MAX_LENGTH,
  AgentTag,
  AgentTags,
  type AgentTagCountDto,
} from "@/definitions/agent.defn";

export function AgentTagsEditor({
  value,
  onChange,
  suggestions,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions: AgentTagCountDto[];
}) {
  const { t, i18n } = useLingui();
  const numberFormat = new Intl.NumberFormat(i18n.locale);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const query = draft.trim().toLowerCase();
  const matches = suggestions
    .filter(({ tag }) => !value.includes(tag) && tag.includes(query))
    .slice(0, 8);

  function add(raw: string) {
    input.current?.focus();
    const parsed = AgentTag.safeParse(raw);
    if (!parsed.success) {
      const text =
        raw.trim() === ""
          ? t`Enter a tag name.`
          : raw.trim().length > AGENT_TAG_MAX_LENGTH
            ? t`Use at most ${AGENT_TAG_MAX_LENGTH} characters per tag.`
            : t`Use letters a–z, numbers, hyphens, underscores, colons or slashes in a tag.`;
      setFeedback({ error: true, text });
      return;
    }
    const tag = parsed.data;
    if (value.includes(tag)) {
      setFeedback({ error: true, text: t`This tag is already selected.` });
      return;
    }
    const next = AgentTags.safeParse([...value, tag]);
    if (!next.success) {
      setFeedback({
        error: true,
        text: t`Remove a tag before adding another. The limit is ${AGENT_TAG_LIMIT}.`,
      });
      return;
    }
    onChange(next.data);
    setDraft("");
    setFeedback({ error: false, text: t`Added tag ${tag}.` });
  }

  return (
    <Field className="gap-2">
      <FieldLabel htmlFor={id}>
        <Trans>Tags</Trans>
      </FieldLabel>
      {value.length > 0 && (
        <ul aria-label={t`Selected tags`} className="flex flex-wrap gap-1">
          {value.map((tag) => (
            <li key={tag} className="max-w-full">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-auto min-h-6 max-w-full bg-subtle pointer-coarse:min-h-11"
                aria-label={t`Remove tag ${tag}`}
                onClick={() => {
                  onChange(value.filter((item) => item !== tag));
                  setFeedback({ error: false, text: t`Removed tag ${tag}.` });
                  input.current?.focus();
                }}
              >
                <span className="wrap-anywhere whitespace-normal">{tag}</span>
                <XIcon aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Input
          id={id}
          ref={input}
          value={draft}
          aria-describedby={`${id}-hint ${id}-feedback`}
          aria-invalid={feedback?.error || undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setDraft(event.target.value);
            setFeedback(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            add(draft);
          }}
        />
        <Button
          type="button"
          variant="ghost"
          className="pointer-coarse:min-h-11"
          onClick={() => {
            add(draft);
          }}
        >
          <Trans>Add tag</Trans>
        </Button>
      </div>
      <FieldDescription id={`${id}-hint`} className="text-xs">
        <Trans>
          Up to {AGENT_TAG_LIMIT} tags, {AGENT_TAG_MAX_LENGTH} characters each.
        </Trans>
      </FieldDescription>
      <p
        id={`${id}-feedback`}
        role="status"
        className={feedback?.error ? "text-sm text-destructive" : "sr-only"}
      >
        {feedback?.text}
      </p>
      {matches.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            <Trans>Suggested tags</Trans>
          </p>
          <div className="flex flex-wrap gap-1">
            {matches.map(({ tag, count }) => (
              <Button
                key={tag}
                type="button"
                variant="ghost"
                size="xs"
                className="h-auto min-h-6 max-w-full pointer-coarse:min-h-11"
                onClick={() => {
                  add(tag);
                }}
                aria-label={t`Add tag ${tag}, agent count: ${count}`}
              >
                <span className="wrap-anywhere whitespace-normal">{tag}</span>
                <span className="text-muted-foreground tabular-nums">
                  {numberFormat.format(count)}
                </span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </Field>
  );
}
