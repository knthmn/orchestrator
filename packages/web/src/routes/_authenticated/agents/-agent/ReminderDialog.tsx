import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatExactTime, RelativeTime } from "@/components/ui/relative-time";
import type { ReminderDto } from "@/definitions/reminder.defn";
import { orpc } from "@/lib/orpc";

export function ReminderDialog({
  reminder,
  onClose,
  onCancelled,
}: {
  reminder: ReminderDto;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const closeRef = useRef<HTMLButtonElement>(null);
  const cancel = useMutation(
    orpc.reminders.cancel.mutationOptions({
      onSuccess: onCancelled,
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: orpc.reminders.key() }),
    }),
  );
  const refused = isDefinedError(cancel.error) ? cancel.error.code : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Reminder</Trans>
          </DialogTitle>
          <DialogDescription>
            <RelativeTime date={reminder.dueAt} />
            {", "}
            {formatExactTime(i18n.locale, reminder.dueAt)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
            {reminder.message}
          </p>
          {cancel.isError ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {refused === "REMINDER_DELIVERED"
                ? t`This reminder is already on the agent's desk, so it can no longer be cancelled.`
                : refused === "REMINDER_NOT_FOUND"
                  ? t`This reminder no longer exists.`
                  : t`The reminder could not be cancelled. Try again.`}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button ref={closeRef} variant="outline" />}>
            <Trans>Close</Trans>
          </DialogClose>
          {refused === undefined ? (
            <Button
              variant="destructive"
              isPending={cancel.isPending}
              onClick={() => {
                cancel.mutate(
                  { reminderId: reminder.id },
                  {
                    onError: (error) => {
                      if (isDefinedError(error)) closeRef.current?.focus();
                    },
                  },
                );
              }}
            >
              <Trans>Cancel reminder</Trans>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
