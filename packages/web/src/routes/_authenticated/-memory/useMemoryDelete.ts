import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { MemoryEntryDto } from "@/definitions/memory.defn";
import { client, orpc } from "@/lib/orpc";
import { randomUuid } from "@/lib/randomUuid";

const deletionKey = ["memory-deletions"];
export const MEMORY_UNDO_DELAY = 8_000;
type Deletion = {
  entry: MemoryEntryDto;
  operationId: string;
  status: "pending" | "deleting" | "failed";
};

export function useMemoryDelete() {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { data: deletions } = useQuery({
    queryKey: deletionKey,
    queryFn: (): Deletion[] => [],
    initialData: [] as Deletion[],
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const change = (id: string, status?: Deletion["status"]) => {
    queryClient.setQueryData<Deletion[]>(deletionKey, (items = []) =>
      status === undefined
        ? items.filter((item) => item.entry.id !== id)
        : items.map((item) =>
            item.entry.id === id ? { ...item, status } : item,
          ),
    );
  };
  const remove = async (entry: MemoryEntryDto) => {
    change(entry.id, "deleting");
    try {
      await client.memory.remove({ entryId: entry.id });
    } catch (error) {
      if (
        !(error instanceof ORPCError) ||
        error.code !== "MEMORY_ENTRY_NOT_FOUND"
      ) {
        change(entry.id, "failed");
        toast.error(t`The entry could not be deleted. Try again.`);
        return;
      }
    }
    await queryClient.invalidateQueries({ queryKey: orpc.memory.key() });
    change(entry.id);
  };
  const undo = (id: string) => {
    change(id);
    toast.dismiss(id);
  };
  const schedule = (entry: MemoryEntryDto) => {
    const items = queryClient.getQueryData<Deletion[]>(deletionKey) ?? [];
    if (items.some((item) => item.entry.id === entry.id)) return;
    const operationId = randomUuid();
    queryClient.setQueryData(deletionKey, [
      ...items,
      { entry, operationId, status: "pending" },
    ]);
    toast(t`Entry deleted`, {
      id: entry.id,
      duration: MEMORY_UNDO_DELAY,
      action: {
        label: t`Undo`,
        onClick: () => {
          undo(entry.id);
        },
      },
    });
    window.setTimeout(() => {
      const current = queryClient.getQueryData<Deletion[]>(deletionKey);
      if (
        current?.some(
          (item) =>
            item.operationId === operationId && item.status === "pending",
        ) === true
      ) {
        toast.dismiss(entry.id);
        void remove(entry);
      }
    }, MEMORY_UNDO_DELAY);
  };
  return { deletions, schedule, undo, retry: remove };
}
