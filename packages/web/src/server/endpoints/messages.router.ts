import { MessageLogDto, MessageLogQuery } from "@/definitions/messageLog.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";

export const messagesRouter = {
  list: authenticatedProcedure
    .input(MessageLogQuery)
    .output(MessageLogDto)
    .handler(({ context, input }) => context.cradle.messageLog.list(input)),
};
