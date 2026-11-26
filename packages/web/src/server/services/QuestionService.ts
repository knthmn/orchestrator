import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type DeskDelivery,
  type DeskQueuedMessage,
  formatMessageId,
  type MessageId,
} from "@/definitions/desk.defn";
import {
  formatQuestionId,
  type OpenQuestionDto,
  type QuestionDto,
  QUESTIONS_SHOWN_MAX,
} from "@/definitions/question.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { peopleQuestionTable } from "@/server/database/message.schema";
import type { DeskSendError } from "@/server/services/DeskService";
import { parseQuotes } from "@/server/services/PeopleMessageService";

type Deps = Pick<Cradle, "database" | "desks">;

type QuestionRow = typeof peopleQuestionTable.$inferSelect;

export type AskError = { type: "QUOTE_NOT_READABLE"; ids: MessageId[] };

export type WithdrawError =
  | { type: "QUESTION_NOT_FOUND" }
  | { type: "QUESTION_CLOSED"; data: { state: "answered" | "withdrawn" } };

export type AnswerError =
  | { type: "QUESTION_NOT_FOUND" }
  | {
      type: "QUESTION_CLOSED";
      data: { state: "answered" | "withdrawn"; answeredBy: string | null };
    }
  | { type: "ANSWER_NOT_AN_OPTION" }
  | { type: "STILL_SENDING" }
  | DeskSendError;

export type Person = { userId: string; name: string };

export class QuestionService {
  constructor(private readonly deps: Deps) {}

  async ask(
    agentId: string,
    input: {
      question: string;
      options: string[];
      freeText: boolean;
      quotes: number[];
      requestId: string;
    },
  ): Promise<Result<QuestionDto, AskError>> {
    const quotes = [...new Set(input.quotes)];
    const unreadable = await this.deps.desks.unreadableQuotes(agentId, quotes);
    if (unreadable.length > 0) {
      return err({
        type: "QUOTE_NOT_READABLE",
        ids: unreadable.map(formatMessageId),
      });
    }
    const snapshot = await this.deps.desks.quotesFor(quotes);
    const [inserted] = await this.deps.database
      .insert(peopleQuestionTable)
      .values({
        agentId,
        question: input.question,
        options: input.options,
        freeText: input.freeText,
        quotes: JSON.stringify(snapshot),
        requestId: input.requestId,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted !== undefined) return ok(toDto(inserted));
    const [existing] = await this.deps.database
      .select()
      .from(peopleQuestionTable)
      .where(
        and(
          eq(peopleQuestionTable.agentId, agentId),
          eq(peopleQuestionTable.requestId, input.requestId),
        ),
      );
    if (existing === undefined) throw new Error("The question was not stored");
    return ok(toDto(existing));
  }

  async withdraw(
    agentId: string,
    questionId: number,
  ): Promise<Result<QuestionDto, WithdrawError>> {
    const [row] = await this.deps.database
      .update(peopleQuestionTable)
      .set({ state: "withdrawn", closedAt: sql`now()` })
      .where(
        and(
          eq(peopleQuestionTable.id, questionId),
          eq(peopleQuestionTable.agentId, agentId),
          eq(peopleQuestionTable.state, "open"),
        ),
      )
      .returning();
    if (row !== undefined) return ok(toDto(row));
    const current = await this.#get(agentId, questionId);
    if (current === undefined) return err({ type: "QUESTION_NOT_FOUND" });
    return err({
      type: "QUESTION_CLOSED",
      data: { state: current.state === "answered" ? "answered" : "withdrawn" },
    });
  }

  async withdrawAll(agentId: string): Promise<void> {
    await this.deps.database
      .update(peopleQuestionTable)
      .set({ state: "withdrawn", closedAt: sql`now()` })
      .where(
        and(
          eq(peopleQuestionTable.agentId, agentId),
          eq(peopleQuestionTable.state, "open"),
        ),
      );
  }

  async list(agentId: string): Promise<QuestionDto[]> {
    const rows = await this.deps.database
      .select()
      .from(peopleQuestionTable)
      .where(eq(peopleQuestionTable.agentId, agentId))
      .orderBy(desc(peopleQuestionTable.askedAt), desc(peopleQuestionTable.id))
      .limit(QUESTIONS_SHOWN_MAX);
    return rows.map(toDto).reverse();
  }

  async answer(
    agentId: string,
    questionId: number,
    person: Person,
    input: {
      text: string;
      requestId: string;
      attachmentIds?: string[];
      delivery?: DeskDelivery;
    },
  ): Promise<
    Result<{ submissionId: number; messageId: MessageId }, AnswerError>
  > {
    const repeated = await this.deps.desks.recorded(agentId, input.requestId);
    if (repeated !== undefined) {
      if (repeated.answersQuestionId === questionId) {
        return this.#deliver(agentId, questionId, person, input);
      }
      return this.#closed(agentId, questionId, person);
    }
    const asked = await this.#get(agentId, questionId);
    if (asked === undefined) return err({ type: "QUESTION_NOT_FOUND" });
    if (!asked.freeText && !asked.options.includes(input.text)) {
      return asked.state === "open"
        ? err({ type: "ANSWER_NOT_AN_OPTION" })
        : this.#closed(agentId, questionId, person);
    }
    const [claimed] = await this.deps.database
      .update(peopleQuestionTable)
      .set({
        state: "answered",
        answeredByUserId: person.userId,
        answeredByName: person.name,
        answerText: input.text,
        closedAt: sql`now()`,
      })
      .where(
        and(
          eq(peopleQuestionTable.id, questionId),
          eq(peopleQuestionTable.agentId, agentId),
          eq(peopleQuestionTable.state, "open"),
        ),
      )
      .returning();
    if (claimed === undefined) return this.#closed(agentId, questionId, person);
    return this.#deliver(agentId, questionId, person, input, claimed.question);
  }

  async #deliver(
    agentId: string,
    questionId: number,
    person: Person,
    input: {
      text: string;
      requestId: string;
      attachmentIds?: string[];
      delivery?: DeskDelivery;
    },
    question?: string,
  ): Promise<
    Result<{ submissionId: number; messageId: MessageId }, AnswerError>
  > {
    const text =
      question ?? (await this.#get(agentId, questionId))?.question ?? "";
    const sent = await this.deps.desks.send(agentId, {
      content: input.text,
      requestId: input.requestId,
      attachmentIds: input.attachmentIds,
      delivery: input.delivery,
      from: { type: "user", userId: person.userId, name: person.name },
      answers: { questionId, question: text },
    });
    const recorded = await this.deps.desks.recorded(agentId, input.requestId);
    if (recorded !== undefined) {
      await this.deps.database
        .update(peopleQuestionTable)
        .set({ answerMessageId: recorded.id })
        .where(eq(peopleQuestionTable.id, questionId));
      return sent;
    }
    if (sent.isErr()) {
      await this.deps.database
        .update(peopleQuestionTable)
        .set(
          sent.error.type === "AGENT_ARCHIVED"
            ? {
                state: "withdrawn",
                answeredByUserId: null,
                answeredByName: null,
                answerText: null,
              }
            : {
                state: "open",
                answeredByUserId: null,
                answeredByName: null,
                answerText: null,
                closedAt: null,
              },
        )
        .where(
          and(
            eq(peopleQuestionTable.id, questionId),
            eq(peopleQuestionTable.state, "answered"),
            eq(peopleQuestionTable.answeredByUserId, person.userId),
          ),
        );
    }
    return sent;
  }

  async reopenWithdrawn(
    agentId: string,
    withdrawn: readonly DeskQueuedMessage[],
  ): Promise<void> {
    for (const item of withdrawn) {
      const messageId = item.data?.id;
      if (item.data?.answers === undefined || messageId === undefined) continue;
      await this.deps.database
        .update(peopleQuestionTable)
        .set({
          state: "open",
          answeredByUserId: null,
          answeredByName: null,
          answerText: null,
          answerMessageId: null,
          closedAt: null,
        })
        .where(
          and(
            eq(peopleQuestionTable.agentId, agentId),
            eq(peopleQuestionTable.state, "answered"),
            eq(peopleQuestionTable.answerMessageId, Number(messageId.slice(1))),
          ),
        );
    }
  }

  async #closed(
    agentId: string,
    questionId: number,
    person: Person,
  ): Promise<Result<never, AnswerError>> {
    const current = await this.#get(agentId, questionId);
    if (current === undefined) return err({ type: "QUESTION_NOT_FOUND" });
    if (
      current.state === "answered" &&
      current.answeredByUserId === person.userId &&
      current.answerMessageId === null
    ) {
      return err({ type: "STILL_SENDING" });
    }
    return err({
      type: "QUESTION_CLOSED",
      data: {
        state: current.state === "withdrawn" ? "withdrawn" : "answered",
        answeredBy: current.answeredByName,
      },
    });
  }

  async openQuestions(): Promise<{
    questions: OpenQuestionDto[];
    total: number;
  }> {
    const open = and(
      eq(peopleQuestionTable.state, "open"),
      isNull(agentTable.archivedAt),
    );
    const [counted] = await this.deps.database
      .select({ total: sql<number>`count(*)::int` })
      .from(peopleQuestionTable)
      .innerJoin(agentTable, eq(agentTable.id, peopleQuestionTable.agentId))
      .where(open);
    const rows = await this.deps.database
      .select({
        question: peopleQuestionTable,
        agentName: agentTable.name,
        agentSlug: agentTable.slug,
        scopeId: agentTable.scopeId,
      })
      .from(peopleQuestionTable)
      .innerJoin(agentTable, eq(agentTable.id, peopleQuestionTable.agentId))
      .where(open)
      .orderBy(desc(peopleQuestionTable.askedAt), desc(peopleQuestionTable.id))
      .limit(QUESTIONS_SHOWN_MAX);
    return {
      questions: rows.map((row) => ({
        ...toDto(row.question),
        agentName: row.agentName,
        agentSlug: row.agentSlug,
        scopeId: row.scopeId,
      })),
      total: counted?.total ?? rows.length,
    };
  }

  async #get(
    agentId: string,
    questionId: number,
  ): Promise<QuestionRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(peopleQuestionTable)
      .where(
        and(
          eq(peopleQuestionTable.id, questionId),
          eq(peopleQuestionTable.agentId, agentId),
        ),
      );
    return row;
  }
}

function toDto(row: QuestionRow): QuestionDto {
  return {
    id: formatQuestionId(row.id),
    agentId: row.agentId,
    question: row.question,
    options: row.options,
    freeText: row.freeText,
    quotes: parseQuotes(row.quotes),
    askedAt: row.askedAt,
    state: row.state,
    answeredBy: row.answeredByName,
    answer: row.answerText,
    closedAt: row.closedAt,
  };
}
