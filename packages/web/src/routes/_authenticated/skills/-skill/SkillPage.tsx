import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { AlertTriangleIcon } from "lucide-react";
import { useState } from "react";

import { Metadata, MetadataItem } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Page, PageHeader } from "@/components/page/Page";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type { SkillDto } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

import { DeleteSkillDialog } from "./DeleteSkillDialog";
import { GlobalLabel } from "./GlobalLabel";
import { PublishDialog, UnpublishDialog } from "./GlobalSkillDialogs";
import { MoveSkillDialog } from "./MoveSkillDialog";
import { SkillFiles } from "./SkillFiles";
import { SkillScopes } from "./SkillScopes";
import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

export function SkillPageStatus({
  failed,
  onRetry,
  isRetrying,
}: {
  failed: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <Page className="max-w-5xl">
      {failed ? (
        <ErrorState
          message={t`The skill could not be loaded.`}
          onRetry={onRetry}
          isRetrying={isRetrying}
        />
      ) : (
        <SkeletonRows label={t`Loading the skill`} />
      )}
    </Page>
  );
}

export function SkillNotFound() {
  return (
    <Page className="max-w-5xl">
      <EmptyState
        title={<Trans>This skill does not exist</Trans>}
        action={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/skills" />}
          >
            <Trans>View skills</Trans>
          </Button>
        }
      />
    </Page>
  );
}

export function SkillPage({
  skill,
  file,
  tab = "content",
}: {
  skill: SkillDto;
  file?: string | undefined;
  tab?: "content" | "scopes" | undefined;
}) {
  const { t } = useLingui();
  const { problem } = useSkillProblemText();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<
    "publish" | "unpublish" | "move" | "delete" | undefined
  >();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const published = skill.publishedAt !== null;
  const closeDialog = () => {
    setDialog(undefined);
  };

  return (
    <Page className="max-w-5xl">
      <PageHeader
        title={skill.name}
        status={published ? <GlobalLabel /> : undefined}
        className="flex-nowrap"
        menu={
          <>
            <DropdownMenuItem
              onClick={() => {
                setDialog(published ? "unpublish" : "publish");
              }}
            >
              {published ? <Trans>Unpublish</Trans> : <Trans>Publish</Trans>}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={scopes.data === undefined}
              onClick={() => {
                setDialog("move");
              }}
            >
              <Trans>Move to scope</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setDialog("delete");
              }}
            >
              <Trans>Delete skill</Trans>
            </DropdownMenuItem>
          </>
        }
      />
      <div className="-mt-4 space-y-2">
        {skill.description === "" ? null : (
          <Description text={skill.description} />
        )}
        <Metadata>
          <MetadataItem label={t`Scope`}>
            <ScopeLink scope={skill.scope} />
          </MetadataItem>
          <MetadataItem label={t`Last edited`}>
            <SkillUpdated skill={skill} />
          </MetadataItem>
        </Metadata>
      </div>
      {scopes.isError && scopes.data === undefined ? (
        <ErrorState
          message={t`Scopes could not be loaded.`}
          onRetry={() => {
            void scopes.refetch();
          }}
          isRetrying={scopes.isFetching}
        />
      ) : null}
      <Tabs
        className="gap-5"
        value={tab}
        onValueChange={(next) => {
          void navigate({
            to: "/skills/$scope/$name",
            params: { scope: skill.scope.slug, name: skill.name },
            search: {
              ...(file === undefined ? {} : { file }),
              ...(next === "scopes" ? { tab: "scopes" as const } : {}),
            },
            resetScroll: false,
          });
        }}
      >
        <TabsList aria-label={t`Skill`}>
          <TabsTab value="content">
            <Trans>Content</Trans>
          </TabsTab>
          <TabsTab value="scopes">
            <Trans>Scopes</Trans>
            {published ? (
              <span className="font-normal text-muted-foreground tabular-nums">
                {skill.usedBy.length}
              </span>
            ) : null}
          </TabsTab>
        </TabsList>
        <TabsPanel value="content">
          {skill.problems.map((code) => (
            <p key={code} className="flex items-start gap-1.5 text-sm">
              <AlertTriangleIcon
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-attention"
              />
              {problem(code)}
            </p>
          ))}
          <SkillFiles skill={skill} path={file} />
        </TabsPanel>
        <TabsPanel value="scopes">
          <SkillScopes
            skill={skill}
            scopes={scopes.data?.scopes}
            onPublish={() => {
              setDialog("publish");
            }}
          />
        </TabsPanel>
      </Tabs>
      {dialog === "publish" ? (
        <PublishDialog skill={skill} onClose={closeDialog} />
      ) : null}
      {dialog === "unpublish" ? (
        <UnpublishDialog skill={skill} onClose={closeDialog} />
      ) : null}
      {dialog === "delete" ? (
        <DeleteSkillDialog skill={skill} onClose={closeDialog} />
      ) : null}
      {dialog === "move" && scopes.data !== undefined ? (
        <MoveSkillDialog
          skill={skill}
          scopes={scopes.data.scopes}
          onClose={closeDialog}
          onMoved={(moved) => {
            void navigate({
              to: "/skills/$scope/$name",
              params: { scope: moved.scope.slug, name: moved.name },
              replace: true,
            });
          }}
        />
      ) : null}
    </Page>
  );
}

const LONG_DESCRIPTION = 280;

function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > LONG_DESCRIPTION;
  return (
    <div>
      <p
        className={cn(
          "max-w-3xl text-sm text-pretty break-words",
          long && !expanded && "line-clamp-3",
        )}
      >
        {text}
      </p>
      {long ? (
        <button
          type="button"
          aria-expanded={expanded}
          className="rounded-sm text-xs text-muted-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          {expanded ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
        </button>
      ) : null}
    </div>
  );
}
