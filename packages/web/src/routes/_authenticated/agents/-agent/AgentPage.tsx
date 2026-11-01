import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { AgentChat } from "@/components/agent-chat/AgentChat";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { AgentDto } from "@/definitions/agent.defn";
import { useTierLabels } from "@/hooks/useTierLabels";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./AgentDialog";

export function AgentPage({ agent }: { agent: AgentDto }) {
  const { t } = useLingui();
  const { tierName } = useTierLabels();
  const queryClient = useQueryClient();
  const { data: authState } = authClient.useSession();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const archived = agent.archivedAt !== null;
  const agentName = agent.name;
  const tier = tierName(agent.tier);

  const heading = useRef<HTMLHeadingElement>(null);
  const [changed, setChanged] = useState<{
    state: "archived" | "revived";
    count: number;
  }>();
  const onSuccess = async (saved: AgentDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
    setArchiving(false);
    setChanged((current) => ({
      state: saved.archivedAt === null ? "revived" : "archived",
      count: (current?.count ?? 0) + 1,
    }));
  };
  const changeCount = changed?.count;
  useEffect(() => {
    if (changeCount !== undefined) heading.current?.focus();
  }, [changeCount]);
  const archive = useMutation(
    orpc.agents.archive.mutationOptions({ onSuccess }),
  );
  const revive = useMutation(orpc.agents.revive.mutationOptions({ onSuccess }));

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-3xl flex-wrap items-start justify-between gap-3 px-4 pt-6">
        <div className="min-w-0 space-y-1">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold break-words outline-none"
          >
            {agent.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {[
              agent.role,
              `@${agent.slug}`,
              t`${tier} tier`,
              archived ? t`Archived` : undefined,
            ]
              .filter((part) => part !== undefined && part !== "")
              .join(" · ")}
          </p>
        </div>
        <p role="status" className="sr-only">
          {changed?.state === "archived" ? (
            <Trans>Agent archived</Trans>
          ) : changed?.state === "revived" ? (
            <Trans>Agent revived</Trans>
          ) : null}
        </p>
        <div className="flex gap-2">
          {archived ? (
            <Button
              variant="outline"
              isPending={revive.isPending}
              onClick={() => {
                revive.mutate({ agentId: agent.id });
              }}
            >
              <Trans>Revive agent</Trans>
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                setEditing(true);
              }}
            >
              <Trans>Edit agent</Trans>
            </Button>
          )}
          {archived || agent.isLead ? null : (
            <Button
              variant="outline"
              onClick={() => {
                archive.reset();
                setArchiving(true);
              }}
            >
              <Trans>Archive agent</Trans>
            </Button>
          )}
        </div>
        {revive.isError ? (
          <p role="alert" className="w-full text-sm text-destructive">
            <Trans>The agent could not be revived. Try again.</Trans>
          </p>
        ) : null}
      </header>
      <AgentChat
        key={agent.id}
        agentId={agent.id}
        agentName={agent.name}
        userId={authState?.user.id ?? ""}
        archived={archived}
      />
      {editing ? (
        <AgentDialog
          agent={agent}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
      <AlertDialog
        open={archiving}
        onOpenChange={(open) => {
          if (!open) setArchiving(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Archive {agentName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                The agent stops its current answer, drops its waiting messages
                and stops its machine. Its history and files stay, and you can
                revive it later.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archive.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The agent could not be archived. Try again.</Trans>
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Keep agent</Trans>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              isPending={archive.isPending}
              onClick={() => {
                archive.mutate({ agentId: agent.id });
              }}
            >
              <Trans>Archive agent</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
