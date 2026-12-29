import type { TSchema } from "typebox";

import {
  type TriggerSchedule,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/trigger.defn";
import { isSafeMemberPath } from "@/server/integrations/cliArchive";
import type { IntegrationCli } from "@/server/integrations/clis";
import { githubKind } from "@/server/integrations/github";
import { gitlabKind } from "@/server/integrations/gitlab";
import { builtInMintedTypes } from "@/server/integrations/mintedTypes";
import { notionKind } from "@/server/integrations/notionKind";
import { oauthKind } from "@/server/integrations/oauthKind";
import { planeKind } from "@/server/integrations/plane";

export type InboundHandlerSpec = {
  name: string;
  type: "webhook" | "schedule";
  schedule?: TriggerSchedule | undefined;
  purpose: string;
  maxRequestsPerHour?: number | undefined;
  source: string;
};

export type OutboundToolSpec = {
  name: string;
  description: string;
  parameters: TSchema;
  source: string;
  files?: Readonly<Record<string, number>>;
};

export type ConfigColumn = {
  name: string;
  label: string;
  description: string;
};

export type ConfigField = {
  name: string;
  label: string;
  description: string;
  columns: ConfigColumn[];
  maxRows: number;
  managerEditable?: true;
};

export type KindConfig = {
  fields: ConfigField[];
  source: string;
};

export type HostSetting = {
  field: string;
  column: string;
  cloudHost?: string | undefined;
  defaultUrl?: string | undefined;
  originOnly?: true | undefined;
  fixed?: true | undefined;
};

export type IntegrationKind = {
  kind: string;
  name: string;
  config?: KindConfig | undefined;
  credential: { description: string; minted?: string | undefined };
  signingSecret?: { description: string } | undefined;
  allowedHosts: string[];
  hostSetting?: HostSetting | undefined;
  handlers: InboundHandlerSpec[];
  tools: OutboundToolSpec[];
  commandSource?: string | undefined;
  cli?: IntegrationCli | undefined;
  ci?: { source: string; objectRef?: RegExp } | undefined;
  objectRef?: { pattern: RegExp; example: string };
  emailSource?: string | undefined;
  commentSource?: string | undefined;
  accountSource?: string | undefined;
};

const NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const HANDLER_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const NAME_CAMEL = /^[a-z][A-Za-z0-9]*$/;

export const builtInKinds: IntegrationKind[] = [
  notionKind,
  githubKind,
  oauthKind,
  gitlabKind,
  planeKind,
];

export function checkKinds(
  kinds: IntegrationKind[],
  mintedTypes: readonly string[] = builtInMintedTypes.map((type) => type.name),
): IntegrationKind[] {
  const seen = new Set<string>();
  for (const kind of kinds) {
    if (!NAME.test(kind.kind) || seen.has(kind.kind)) {
      throw new Error(`Invalid or repeated integration kind ${kind.kind}`);
    }
    seen.add(kind.kind);
    const minted = kind.credential.minted;
    if (minted !== undefined && !mintedTypes.includes(minted)) {
      throw new Error(
        `The integration kind ${kind.kind} uses an unknown minted credential type ${minted}`,
      );
    }
    const handlers = new Set<string>();
    for (const handler of kind.handlers) {
      if (!HANDLER_NAME.test(handler.name) || handlers.has(handler.name)) {
        throw new Error(
          `Invalid or repeated handler ${handler.name} of integration kind ${kind.kind}`,
        );
      }
      if (
        handler.maxRequestsPerHour !== undefined &&
        (handler.maxRequestsPerHour < 1 ||
          handler.maxRequestsPerHour > WEBHOOK_RATE_MAX_PER_HOUR)
      ) {
        throw new Error(
          `The handler ${handler.name} of ${kind.kind} has an invalid request limit`,
        );
      }
      if (handler.type === "schedule" && handler.schedule === undefined) {
        throw new Error(
          `The schedule handler ${handler.name} of ${kind.kind} needs a schedule`,
        );
      }
      handlers.add(handler.name);
    }
    const fields = new Set<string>();
    for (const field of kind.config?.fields ?? []) {
      if (
        !NAME_CAMEL.test(field.name) ||
        fields.has(field.name) ||
        field.columns.length === 0 ||
        field.maxRows < 1 ||
        new Set(field.columns.map((column) => column.name)).size !==
          field.columns.length ||
        !field.columns.every((column) => NAME_CAMEL.test(column.name))
      ) {
        throw new Error(
          `Invalid or repeated config field ${field.name} of integration kind ${kind.kind}`,
        );
      }
      fields.add(field.name);
    }
    const hostField = kind.config?.fields.find(
      (field) => field.name === kind.hostSetting?.field,
    );
    if (
      kind.hostSetting !== undefined &&
      (hostField?.maxRows !== 1 ||
        !hostField.columns.some(
          (column) => column.name === kind.hostSetting?.column,
        ))
    ) {
      throw new Error(
        `The host setting of integration kind ${kind.kind} must name a column of a single-entry config field`,
      );
    }
    if (kind.cli !== undefined) checkCli(kind.kind, kind.cli);
    const tools = new Set<string>();
    for (const tool of kind.tools) {
      if (!NAME.test(tool.name) || tools.has(tool.name)) {
        throw new Error(
          `Invalid or repeated tool ${tool.name} of integration kind ${kind.kind}`,
        );
      }
      tools.add(tool.name);
    }
  }
  return kinds;
}

const CLI_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const SHA256 = /^[0-9a-f]{64}$/;

function checkCli(kind: string, cli: IntegrationCli) {
  const valid =
    CLI_NAME.test(cli.name) &&
    cli.version !== "" &&
    Object.values(cli.builds).every(
      (build) =>
        build.url.startsWith("https://") &&
        URL.canParse(build.url) &&
        SHA256.test(build.sha256) &&
        (build.member === undefined || isSafeMemberPath(build.member)),
    );
  if (!valid) {
    throw new Error(`Invalid client of integration kind ${kind}`);
  }
}

export function toolName(kind: string, tool: string): string {
  return `${kind}_${tool}`;
}
