import { HIDDEN_CHARACTER } from "@/definitions/webhookProposal.defn";

const HIDDEN_CHARACTERS = new RegExp(HIDDEN_CHARACTER, "gu");

export function showHidden(text: string): string {
  return text.replace(
    HIDDEN_CHARACTERS,
    (character) =>
      `\\u{${(character.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}}`,
  );
}

export function hasHidden(code: string): boolean {
  return HIDDEN_CHARACTER.test(code.replaceAll("\r\n", "\n"));
}
