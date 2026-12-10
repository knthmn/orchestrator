export const EMPTY_ANSWER_PLACEHOLDER = "(no content)";

export function isBlankAnswerText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === "" || trimmed === EMPTY_ANSWER_PLACEHOLDER;
}
