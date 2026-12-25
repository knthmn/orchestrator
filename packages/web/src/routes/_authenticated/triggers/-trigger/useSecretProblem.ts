import { useLingui } from "@lingui/react/macro";

import type { SecretProblem } from "./secretDraft";

export function useSecretProblem() {
  const { t } = useLingui();
  return (problem: SecretProblem): string => {
    switch (problem) {
      case "name":
        return t`Enter a name of letters, digits, dots, dashes and underscores, such as API_TOKEN.`;
      case "value":
        return t`Enter a value of 4 to 8,192 characters.`;
      case "choose":
        return t`Choose a shared secret.`;
      case "duplicate":
        return t`Two secrets have this name. Rename or remove one.`;
      case "confirm":
        return t`Keep or remove each shared secret.`;
      case "signing":
        return t`This is the signing key, which the handler reads as trigger.signingSecret. Remove it here or choose another signing key.`;
    }
  };
}
