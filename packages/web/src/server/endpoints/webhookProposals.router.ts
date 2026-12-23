import type { TriggerCreator } from "@/definitions/trigger.defn";
import { TriggerDto, TriggerTestDto } from "@/definitions/trigger.defn";
import {
  ProposalActivateInput,
  ProposalApproveInput,
  ProposalRejectInput,
  ProposalTestInput,
  WebhookReviewDto,
  WebhookReviewRef,
  WebhookTakeOverInput,
  WebhookToReviewListDto,
} from "@/definitions/webhookProposal.defn";
import {
  authenticatedProcedure,
  credentialProcedure,
} from "@/server/endpoints/procedure";
import { triggerDto, triggerErrors } from "@/server/endpoints/triggers.router";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

function person(user: {
  id: string;
  name: string;
  email: string;
}): TriggerCreator & { type: "user" } {
  return { type: "user", userId: user.id, name: user.name || user.email };
}

export const webhookProposalsRouter = {
  list: authenticatedProcedure
    .output(WebhookToReviewListDto)
    .handler(async ({ context }) => ({
      webhooks: await context.cradle.webhookProposals.toReview(),
    })),
  review: authenticatedProcedure
    .input(WebhookReviewRef)
    .output(WebhookReviewDto)
    .handler(async ({ context, input }) => {
      const { webhookProposals, triggers } = context.cradle;
      const [{ proposal, approved }, found] = await Promise.all([
        webhookProposals.review(input.webhookId),
        triggers.get(input.webhookId),
      ]);
      return {
        webhookName:
          found.isOk() && found.value.webhook !== null
            ? found.value.name
            : null,
        proposal:
          proposal === null ? null : await webhookProposals.toDto(proposal),
        approved:
          approved === null ? null : await webhookProposals.toDto(approved),
      };
    }),
  activate: credentialProcedure
    .errors(triggerErrors)
    .input(ProposalActivateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.webhookProposals.activate(
            input,
            person(context.user),
          ),
          errors,
        ),
      ),
    ),
  approve: credentialProcedure
    .errors(triggerErrors)
    .input(ProposalApproveInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.webhookProposals.approve(
            input,
            person(context.user),
          ),
          errors,
        ),
      ),
    ),
  reject: authenticatedProcedure
    .errors(triggerErrors)
    .input(ProposalRejectInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.webhookProposals.reject(
          input,
          person(context.user),
        ),
        errors,
      );
    }),
  test: credentialProcedure
    .errors(triggerErrors)
    .input(ProposalTestInput)
    .output(TriggerTestDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.webhookProposals.test(input),
        errors,
      ),
    ),
  takeOver: credentialProcedure
    .errors(triggerErrors)
    .input(WebhookTakeOverInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.webhookProposals.takeOver(
            input,
            person(context.user),
          ),
          errors,
        ),
      ),
    ),
};
