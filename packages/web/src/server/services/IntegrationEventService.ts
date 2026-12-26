import { and, eq, isNotNull, min, sql, type SQL } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  GMAIL_EVENT_RETENTION_MS,
  IGNORED_REASONS,
  INTEGRATION_EVENTS_PAGE_SIZE,
  type IntegrationEventDetailsDto,
  type IntegrationEventDto,
  type IntegrationEventLookup,
  type IntegrationEventOutcome,
  type IntegrationEventReason,
  type IntegrationEventsInput,
  type IntegrationEventsPage,
  type InboundReason,
  REJECTED_REASONS,
} from "@/definitions/integrationEvent.defn";
import type {
  TriggerLogEntry,
  TriggerResponse,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import {
  gmailEventTable,
  gmailWatchTable,
} from "@/server/database/integration.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";

type Deps = Pick<Cradle, "database" | "integrations" | "secrets">;

type EventRow = {
  id: string;
  received_iso: string;
  sender_id: string | null;
  sender_handle: string | null;
  sender_name: string | null;
  person_email: string | null;
  object_ref: string | null;
  object_label: string | null;
  ci_commit: string | null;
  ci_summary: string | null;
  outcome: IntegrationEventOutcome;
  reason: IntegrationEventReason | null;
  lookup: IntegrationEventLookup | null;
  error: string | null;
  agent_ids: string[];
  routed_id: string | null;
  routed_name: string | null;
  response: TriggerResponse | null;
  log: TriggerLogEntry[];
};

type EventTextRow = Pick<
  EventRow,
  | "id"
  | "sender_id"
  | "sender_handle"
  | "sender_name"
  | "person_email"
  | "object_ref"
  | "object_label"
  | "ci_commit"
>;

type EventScope = { id: string; gmail: boolean; triggerIds: string[] };

const RECEIVED_AT = sql`to_char(e.received_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const COLLATOR = new Intl.Collator("en");

function outcomeFilter(input: IntegrationEventsInput): SQL {
  return input.outcomes.length === 0
    ? sql`e.outcome <> 'ignored'`
    : sql`e.outcome in ${input.outcomes}`;
}

function storedOrder(input: IntegrationEventsInput): SQL {
  const direction = input.direction === "asc" ? sql`asc` : sql`desc`;
  switch (input.sort) {
    case "time":
      return sql`e.received_at ${direction}, e.id ${direction}`;
    case "outcome":
      return sql`e.outcome ${direction}, e.received_at desc, e.id desc`;
    default:
      return sql`e.received_at desc, e.id desc`;
  }
}

function pageOffset(input: IntegrationEventsInput): number {
  return (input.page - 1) * INTEGRATION_EVENTS_PAGE_SIZE;
}

export class IntegrationEventService {
  constructor(private readonly deps: Deps) {}

  async list(
    input: IntegrationEventsInput,
  ): Promise<Result<IntegrationEventsPage, { type: "INTEGRATION_NOT_FOUND" }>> {
    const scope = await this.#scope(input.integrationId);
    if (scope === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
    const [found, lastRefusal, recordedSince] = await Promise.all([
      input.search === "" && (input.sort === "time" || input.sort === "outcome")
        ? this.#storedPage(scope, input)
        : this.#visiblePage(scope, input),
      this.#lastRefusal(input.integrationId),
      scope.gmail ? this.#recordedSince(scope.id) : null,
    ]);
    return ok({
      events: found.rows.map((row) => this.#toDto(row)),
      total: found.total,
      lastRefusal,
      recordedSince,
    });
  }

  async #storedPage(
    scope: EventScope,
    input: IntegrationEventsInput,
  ): Promise<{ rows: EventRow[]; total: number }> {
    const source = eventSource(scope);
    const where = outcomeFilter(input);
    const [rows, count] = await Promise.all([
      this.deps.database.execute<EventRow>(
        sql`select e.*, ${RECEIVED_AT} as received_iso from (${source}) e where ${where}
          order by ${storedOrder(input)}
          limit ${INTEGRATION_EVENTS_PAGE_SIZE} offset ${pageOffset(input)}`,
      ),
      this.deps.database.execute<{ total: number }>(
        sql`select count(*)::int as total from (${source}) e where ${where}`,
      ),
    ]);
    return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
  }

  async #visiblePage(
    scope: EventScope,
    input: IntegrationEventsInput,
  ): Promise<{ rows: EventRow[]; total: number }> {
    const source = eventSource(scope);
    const stored = await this.deps.database.execute<EventTextRow>(
      sql`select e.id, e.sender_id, e.sender_handle, e.sender_name, e.person_email, e.object_ref, e.object_label, e.ci_commit
        from (${source}) e where ${outcomeFilter(input)} order by ${storedOrder(input)}`,
    );
    const ids = this.#visibleIds(stored.rows, input);
    const page = ids.slice(
      pageOffset(input),
      pageOffset(input) + INTEGRATION_EVENTS_PAGE_SIZE,
    );
    if (page.length === 0) return { rows: [], total: ids.length };
    const { rows } = await this.deps.database.execute<EventRow>(
      sql`select e.*, ${RECEIVED_AT} as received_iso from (${eventSource(scope, page)}) e`,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      rows: page.flatMap((id) => byId.get(id) ?? []),
      total: ids.length,
    };
  }

  #visibleIds(rows: EventTextRow[], input: IntegrationEventsInput): string[] {
    const redacted = new Map<string, string>();
    const show = (text: string | null) => {
      if (text === null) return null;
      const known = redacted.get(text);
      if (known !== undefined) return known;
      const shown = this.deps.secrets.redactor.redact(text);
      redacted.set(text, shown);
      return shown;
    };
    const search = input.search.toLowerCase();
    const found = rows.flatMap((row) => {
      const commit = show(row.ci_commit);
      const sender =
        row.sender_id === null
          ? commit === null
            ? []
            : ["CI summary", `Commit ${commit}`]
          : [row.sender_name, row.sender_handle, row.sender_id].map(show);
      const object = [row.object_label, row.object_ref].map(show);
      const text = [...sender, row.person_email, ...object]
        .filter((part) => part !== null)
        .join(" ")
        .toLowerCase();
      if (!text.includes(search)) return [];
      const [key = null] = (input.sort === "object" ? object : sender).filter(
        (part) => part !== null,
      );
      return [{ id: row.id, key: key?.toLowerCase() ?? null }];
    });
    if (input.sort === "sender" || input.sort === "object") {
      const direction = input.direction === "asc" ? 1 : -1;
      found.sort((a, b) =>
        a.key === null || b.key === null
          ? Number(a.key === null) - Number(b.key === null)
          : direction * COLLATOR.compare(a.key, b.key),
      );
    }
    return found.map((row) => row.id);
  }

  async latest(
    integrationId: string,
  ): Promise<
    Result<IntegrationEventDto | null, { type: "INTEGRATION_NOT_FOUND" }>
  > {
    const scope = await this.#scope(integrationId);
    if (scope === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
    const { rows } = await this.deps.database.execute<EventRow>(
      sql`select e.*, ${RECEIVED_AT} as received_iso from (${eventSource(scope)}) e
        where e.outcome <> 'ignored' and e.ci_commit is null
        order by e.received_at desc, e.id desc limit 1`,
    );
    return ok(rows[0] === undefined ? null : this.#toDto(rows[0]));
  }

  async get(
    integrationId: string,
    eventId: string,
  ): Promise<
    Result<
      IntegrationEventDetailsDto,
      { type: "INTEGRATION_NOT_FOUND" } | { type: "EVENT_NOT_FOUND" }
    >
  > {
    const scope = await this.#scope(integrationId);
    if (scope === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
    const { rows } = await this.deps.database.execute<EventRow>(
      sql`select e.*, ${RECEIVED_AT} as received_iso from (${eventSource(scope)}) e where e.id = ${eventId} limit 1`,
    );
    const [row] = rows;
    if (row === undefined) return err({ type: "EVENT_NOT_FOUND" });
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    return ok({
      ...this.#toDto(row),
      response:
        row.response === null
          ? null
          : {
              status: row.response.status,
              headers: row.response.headers.map(([name, value]) => [
                name,
                redact(value),
              ]),
              body: redact(row.response.body),
            },
      log: row.log.map((entry) => redactLogEntry(entry, redact)),
      ciSummary: row.ci_summary === null ? null : redact(row.ci_summary),
    });
  }

  async #scope(integrationId: string): Promise<EventScope | undefined> {
    const found = await this.deps.integrations.get(integrationId);
    if (found.isErr()) return undefined;
    const triggers = await this.deps.database
      .select({ id: triggerTable.id })
      .from(triggerTable)
      .where(eq(triggerTable.integrationId, integrationId));
    return {
      id: integrationId,
      gmail: found.value.authMode === "oauth_account",
      triggerIds: triggers.map((trigger) => trigger.id),
    };
  }

  async #lastRefusal(
    integrationId: string,
  ): Promise<IntegrationEventsPage["lastRefusal"]> {
    const [row] = await this.deps.database
      .select({
        at: webhookTable.lastRefusedAt,
        reason: webhookTable.lastRefusedReason,
      })
      .from(webhookTable)
      .innerJoin(triggerTable, eq(triggerTable.id, webhookTable.triggerId))
      .where(
        and(
          eq(triggerTable.integrationId, integrationId),
          isNotNull(webhookTable.lastRefusedAt),
        ),
      )
      .orderBy(sql`${webhookTable.lastRefusedAt} desc`)
      .limit(1);
    return row === undefined || row.at === null || row.reason === null
      ? null
      : { at: row.at, reason: row.reason };
  }

  #toDto(row: EventRow): IntegrationEventDto {
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    const redactNullable = (text: string | null) =>
      text === null ? null : redact(text);
    return {
      id: row.id,
      receivedAt: new Date(row.received_iso),
      sender:
        row.sender_id === null
          ? null
          : {
              id: redact(row.sender_id),
              ...(row.sender_handle === null
                ? {}
                : { handle: redact(row.sender_handle) }),
              ...(row.sender_name === null
                ? {}
                : { displayName: redact(row.sender_name) }),
            },
      personEmail: row.person_email,
      objectRef: redactNullable(row.object_ref),
      objectLabel: redactNullable(row.object_label),
      ciCommit: redactNullable(row.ci_commit),
      outcome: row.outcome,
      reason: row.reason,
      lookup: row.lookup,
      error: redactNullable(row.error),
      agentIds: row.agent_ids,
      routedThrough:
        row.routed_id === null || row.routed_name === null
          ? null
          : { id: row.routed_id, name: row.routed_name },
    };
  }

  async #recordedSince(integrationId: string): Promise<Date | null> {
    const [watch] = await this.deps.database
      .select({ at: gmailWatchTable.eventsRecordedSince })
      .from(gmailWatchTable)
      .where(eq(gmailWatchTable.integrationId, integrationId));
    const [oldest] = await this.deps.database
      .select({ at: min(gmailEventTable.receivedAt) })
      .from(gmailEventTable)
      .where(eq(gmailEventTable.integrationId, integrationId));
    const dates = [watch?.at, oldest?.at]
      .filter((at) => at != null)
      .map((at) => at.getTime());
    const since = Math.min(...dates);
    return dates.length === 0 || since < Date.now() - GMAIL_EVENT_RETENTION_MS
      ? null
      : new Date(since);
  }
}

const FIXED_LOG_FIELDS = new Set(["type", "reason", "lookup", "outcome"]);

function redactLogEntry(
  entry: TriggerLogEntry,
  redact: (text: string) => string,
): TriggerLogEntry {
  return Object.fromEntries(
    Object.entries(entry).map(([field, value]: [string, unknown]) => [
      field,
      FIXED_LOG_FIELDS.has(field)
        ? value
        : typeof value === "string"
          ? redact(value)
          : Array.isArray(value)
            ? value.map((item: unknown) =>
                typeof item === "string" ? redact(item) : item,
              )
            : value,
    ]),
  ) as TriggerLogEntry;
}

function eventSource(scope: EventScope, ids?: string[]): SQL {
  return scope.gmail
    ? gmailEvents(scope.id, ids)
    : sql`${webhookEvents(scope.id, scope.triggerIds, ids)} union all ${ciEvents(scope.id, ids)}`;
}

function gmailEvents(integrationId: string, ids?: string[]): SQL {
  const chosen = (id: SQL) =>
    ids === undefined ? sql`true` : sql`${id} in ${ids}`;
  const prefix = `gmail:${integrationId}:`;
  return sql`
    select g.message_id as id, g.received_at, g.sender_address as sender_id,
      null::text as sender_handle, g.sender_name, null::text as person_email,
      null::text as object_ref, null::text as object_label,
      g.outcome, g.reason,
      case when g.reason = 'unknown sender' and g.sender_address is not null
        then 'no match' end as lookup,
      g.error,
      case when g.agent_id is null or g.outcome <> 'delivered' then '[]'::jsonb
        else jsonb_build_array(g.agent_id) end as agent_ids,
      null::text as routed_id, null::text as routed_name,
      null::jsonb as response, '[]'::jsonb as log,
      null::text as ci_commit, null::text as ci_summary
    from gmail_event g
    where g.integration_id = ${integrationId} and ${chosen(sql`g.message_id`)}
    union all
    select m.message_id, m.sent_at, m.sender->'externalUser'->>'id',
      null, m.sender->'externalUser'->>'displayName', null, null, null,
      'delivered', null, null, null, jsonb_build_array(m.recipient_agent_id),
      null, null, null, '[]'::jsonb, null, null
    from (
      select d.sent_at, d.sender, d.recipient_agent_id,
        convert_from(substring(d.request_id from ${prefix.length + 1}::int), 'UTF8') as message_id
      from desk_message d
      join agent a on a.id = d.recipient_agent_id
      join durable_session s on s.id = a.desk_session_id
      where d.sender->>'type' = 'external'
        and d.sender->>'integrationId' = ${integrationId}
        and position(convert_to(${prefix}, 'UTF8') in d.request_id) = 1
        and exists (
          select 1 from durable_submission accepted
          where accepted.session_key = s.key
            and accepted.request_id = to_json(convert_from(d.request_id, 'UTF8'))::text
        )
    ) m
    where ${chosen(sql`m.message_id`)} and not exists (
      select 1 from gmail_event g
      where g.integration_id = ${integrationId} and g.message_id = m.message_id
    )`;
}

function ciEvents(integrationId: string, ids?: string[]): SQL {
  const chosen = ids === undefined ? sql`true` : sql`c.id in ${ids}`;
  return sql`
    select c.id::text, c.created_at, null, null, null, null, c.object_ref, null,
      case c.status when 'sent' then 'delivered' when 'limited' then 'skipped'
        when 'sending' then 'pending' else 'not recorded' end,
      case when c.status = 'limited' then 'ci limit'
        when c.status = 'sent' and c.agent_id is null then 'agent missing' end,
      null, null,
      case when c.status = 'sent' and c.agent_id is not null
        then jsonb_build_array(c.agent_id) else '[]'::jsonb end,
      null, null, null, '[]'::jsonb, c.sha, c.text
    from ci_summary c
    where c.integration_id = ${integrationId} and ${chosen}`;
}

const REASONS_IN_LOG = {
  "unknown sender": "unknown sender",
  "not owned": "no owner",
  "no receiver": "no event agent",
  "no integration": "no connection",
} as const satisfies Partial<
  Record<TriggerLogEntry["type"], IntegrationEventReason>
>;

const REASONS_IN_RESPONSE: Record<string, InboundReason> = {
  "Invalid signature": "invalid signature",
  "bad signature": "invalid signature",
  "Stale timestamp": "stale signature",
  // bearer:disable javascript_lang_hardcoded_secret
  "no signing secret yet": "no signing secret",
  "invalid JSON": "invalid body",
};

function mapped(value: SQL, mapping: Record<string, string>): SQL {
  const cases = Object.entries(mapping).map(
    ([from, to]) => sql`when ${from}::text then ${to}::text`,
  );
  return sql`case ${value} ${sql.join(cases, sql` `)} end`;
}

const LOGGED_REASON = `$[*] ? (${Object.keys(REASONS_IN_LOG)
  .map((type) => `@.type == "${type}"`)
  .join(" || ")})`;

function webhookEvents(
  integrationId: string,
  triggerIds: string[],
  ids?: string[],
): SQL {
  const chosen = ids === undefined ? sql`true` : sql`q.id in ${ids}`;
  const [onlyTrigger] = triggerIds;
  const received =
    onlyTrigger === undefined
      ? sql`false`
      : triggerIds.length === 1
        ? sql`q.trigger_id = ${onlyTrigger}`
        : sql`q.trigger_id in ${triggerIds}`;
  return sql`
    select q.id::text as id, q.received_at,
      s.sender->>'id' as sender_id, s.sender->>'handle' as sender_handle,
      s.sender->>'displayName' as sender_name, person.email as person_email,
      s.object_ref, r.inbound->>'objectLabel' as object_label,
      o.outcome,
      case when o.outcome in ('delivered', 'pending', 'failed', 'not recorded')
        then null else c.reason end as reason,
      case when o.outcome = 'skipped' then l.entry->>'lookup' end as lookup,
      case o.outcome when 'failed' then r.error
        when 'skipped' then l.entry->>'error' end as error,
      case when o.outcome = 'delivered' then d.agent_ids else '[]'::jsonb end as agent_ids,
      through.id::text as routed_id, through.name as routed_name,
      r.response, coalesce(r.log, '[]'::jsonb) as log,
      null::text as ci_commit, null::text as ci_summary
    from webhook_request q
    join integration i on i.id = ${integrationId}
    left join trigger_run r
      on r.trigger_id = q.trigger_id and r.run_key = 'webhook:' || q.id::text
    cross join lateral (
      select jsonb_path_query_first(r.log, ${LOGGED_REASON}::jsonpath) as entry
    ) l
    cross join lateral (
      select (
        select coalesce(jsonb_agg(distinct sent.agent_id), '[]'::jsonb)
        from (
          select m.message->'agentId' as agent_id, m.message->>'to' as address, count(*) as total
          from jsonb_array_elements(r.messages) as m(message)
          where m.message->>'agentId' is not null
          group by 1, 2
        ) sent
        where sent.total > (
          select count(*) from jsonb_array_elements(r.log) as skipped(item)
          where skipped.item->>'type' = 'dropped'
            and skipped.item->>'to' = sent.address
        )
      ) as agent_ids
    ) d
    cross join lateral (
      select coalesce(
        r.inbound->>'reason',
        ${mapped(sql`r.response->>'body'`, REASONS_IN_RESPONSE)},
        case when l.entry->>'type' = 'no receiver' and l.entry->>'reason' = 'archived'
          then 'agent archived' end,
        case when l.entry->>'type' = 'no integration' and l.entry->>'reason' = 'not minted'
          then 'no app credential' end,
        ${mapped(sql`l.entry->>'type'`, REASONS_IN_LOG)},
        case jsonb_path_query_first(r.log, '$[*] ? (@.type == "dropped")')->>'reason'
          when 'archived' then 'agent archived'
          when 'not found' then 'agent missing'
          when 'not a target' then 'agent missing' end,
        case when jsonb_path_exists(r.log, '$[*] ? (@.type == "signing secret")')
          then 'setup' end
      ) as reason
    ) c
    cross join lateral (
      select case
        when r.id is null then
          case when octet_length(q.body) = q.body_size then 'pending' else 'not recorded' end
        when r.status = 'pending' then 'pending'
        when c.reason in ${[...REJECTED_REASONS]} then 'rejected'
        when r.status = 'failed' then 'failed'
        when r.status = 'delivered' and jsonb_array_length(d.agent_ids) > 0 then 'delivered'
        when c.reason in ${[...IGNORED_REASONS]} then 'ignored'
        when c.reason is not null then 'skipped'
        else 'not recorded'
      end as outcome
    ) o
    cross join lateral (
      select
        coalesce(
          r.inbound->'externalUser',
          r.messages->0->'external'->'externalUser',
          case when l.entry->>'type' = 'unknown sender' then jsonb_build_object(
            'id', l.entry->>'externalUserId', 'handle', l.entry->>'handle') end
        ) as sender,
        coalesce(
          r.inbound->>'objectRef',
          r.messages->0->'external'->>'objectRef',
          l.entry->>'objectRef'
        ) as object_ref
    ) s
    left join external_identity known
      on known.kind = i.kind and known.external_user_id = s.sender->>'id'
    left join "user" person on person.id = known.user_id
    left join integration through on through.id = coalesce(
      r.inbound->>'routedIntegrationId', r.messages->0->>'integrationId')::uuid
    where ${received} and ${chosen}`;
}
