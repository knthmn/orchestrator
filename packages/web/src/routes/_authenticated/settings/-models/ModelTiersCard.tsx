import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import type { ModelTierDto, ModelTierName } from "@/definitions/modelTier.defn";
import { useTierLabels } from "@/hooks/useTierLabels";
import { orpc } from "@/lib/orpc";

import { TierDialog } from "./TierDialog";

export function ModelTiersCard() {
  const tiers = useQuery(orpc.modelTiers.list.queryOptions());
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const [editing, setEditing] = useState<ModelTierName | undefined>();
  const connections = list.data?.connections ?? [];
  const editingTier = tiers.data?.tiers.find((item) => item.tier === editing);
  const medium = tiers.data?.tiers.find((item) => item.tier === "medium");

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Model tiers</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Agents ask for a small, medium or large model. Choose the model of
            each tier. A tier without a model cannot answer.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {tiers.isPending || list.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            <Trans>Loading tiers…</Trans>
          </p>
        ) : tiers.isError || list.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The tiers could not be loaded. Reload the page.</Trans>
          </p>
        ) : (
          <>
            {medium === undefined || medium.available ? null : (
              <p className="rounded-md border px-3 py-2 text-sm">
                {medium.model === null ? (
                  <Trans>
                    Agents cannot run until the medium tier has a model.
                  </Trans>
                ) : (
                  <Trans>
                    The model of the medium tier is not available, so agents
                    cannot run. Choose another model.
                  </Trans>
                )}
              </p>
            )}
            <ul className="divide-y">
              {tiers.data.tiers.map((tier) => (
                <TierRow
                  key={tier.tier}
                  tier={tier}
                  connections={connections}
                  onEdit={() => {
                    setEditing(tier.tier);
                  }}
                />
              ))}
            </ul>
          </>
        )}
      </CardContent>
      {editingTier === undefined ? null : (
        <TierDialog
          key={editingTier.tier}
          tier={editingTier}
          connections={connections}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </Card>
  );
}

function TierRow({
  tier,
  connections,
  onEdit,
}: {
  tier: ModelTierDto;
  connections: readonly ModelConnectionDto[];
  onEdit: () => void;
}) {
  const { t } = useLingui();
  const { tierName, thinkingLevelName } = useTierLabels();
  const name = tierName(tier.tier);
  const summaryId = useId();

  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-4 rounded-md py-3 text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={t`Change the ${name} tier`}
        aria-describedby={summaryId}
        aria-haspopup="dialog"
        onClick={onEdit}
      >
        <span className="min-w-0 space-y-0.5">
          <span className="block font-medium">{name}</span>
          <span
            id={summaryId}
            className="block text-sm break-words text-muted-foreground"
          >
            <TierModelText
              tier={tier}
              connections={connections}
              thinkingLevelName={thinkingLevelName}
            />
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      </button>
    </li>
  );
}

function TierModelText({
  tier,
  connections,
  thinkingLevelName,
}: {
  tier: ModelTierDto;
  connections: readonly ModelConnectionDto[];
  thinkingLevelName: ReturnType<typeof useTierLabels>["thinkingLevelName"];
}) {
  const selected = tier.model;
  if (selected === null) return <Trans>Not set</Trans>;
  const modelId = selected.modelId;
  if (!tier.available) return <Trans>Not available: {modelId}</Trans>;
  const connection = connections.find(
    (item) => item.id === selected.connectionId,
  );
  const model = connection?.models.find((item) => item.id === modelId);
  return (
    <>
      {connection?.name ?? selected.connectionId} · {model?.name ?? modelId} ·{" "}
      {thinkingLevelName(selected.thinkingLevel)}
    </>
  );
}
