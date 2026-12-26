import { useLingui } from "@lingui/react/macro";

import type {
  ExternalIdentityRef,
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

export function accountHost({
  kind,
  externalUserId,
}: ExternalIdentityRef): string | null {
  const end = kind === "gitlab" ? externalUserId.indexOf("/") : -1;
  return end === -1 ? null : externalUserId.slice(0, end);
}

export function accountLabel(account: LinkedAccountDto): string {
  const name = accountName(account);
  const host = accountHost(account);
  return host === null || name === account.externalUserId
    ? name
    : `${name} (${host})`;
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
    service: (
      kind: string,
      kinds: readonly IntegrationKindDto[],
      host: string | null = null,
    ): string => {
      if (kind === "oauth") return t`Gmail`;
      if (kind === "gitlab" && host === null) return t`GitLab.com`;
      const name = kinds.find((item) => item.kind === kind)?.name ?? kind;
      return host === null ? name : t`${name}, ${host}`;
    },
  };
}
