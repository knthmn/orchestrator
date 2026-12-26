import { useLingui } from "@lingui/react/macro";

import type {
  ExternalIdentitySource,
  IntegrationKindDto,
  LinkedAccountDto,
  PersonDto,
} from "@/definitions/integration.defn";

export function personName(person: PersonDto): string {
  return person.name.trim() || person.email;
}

export function accountName(
  account: Pick<
    LinkedAccountDto,
    "handle" | "source" | "email" | "externalUserId"
  >,
): string {
  return (
    account.handle ??
    (account.source === "email" ? account.email : null) ??
    account.externalUserId
  );
}

export function usePeopleLabels() {
  const { t } = useLingui();
  const sources: Record<ExternalIdentitySource, string> = {
    signin: t`Sign-in`,
    email: t`Email match`,
    manual: t`Account ID`,
  };
  const linkedVia: Record<ExternalIdentitySource, string> = {
    signin: t`Linked via sign-in`,
    email: t`Linked via email match`,
    manual: t`Linked via account ID`,
  };
  return {
    sources,
    linkedVia,
    service: (kind: string, kinds: readonly IntegrationKindDto[]): string => {
      if (kind === "oauth") return t`Gmail`;
      if (kind === "gitlab") return t`GitLab.com`;
      return kinds.find((item) => item.kind === kind)?.name ?? kind;
    },
  };
}
