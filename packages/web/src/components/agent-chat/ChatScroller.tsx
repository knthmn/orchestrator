import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowDownIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";

import { pageWidth } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";

export type ScrollAnchor =
  | { kind: "offset"; key: string; offset: number; nonce: number }
  | { kind: "end"; nonce: number };

const VIEWPORT = "[data-slot=message-scroller-viewport]";

export function measureAnchor(
  container: HTMLElement | null,
  key: string | undefined,
): { atEnd: boolean; key: string; offset: number } | undefined {
  const viewport = container?.querySelector<HTMLElement>(VIEWPORT);
  if (viewport === null || viewport === undefined) return undefined;
  const atEnd =
    viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 8;
  const top = viewport.getBoundingClientRect().top;
  const items = [
    ...viewport.querySelectorAll<HTMLElement>("[data-message-id]"),
  ];
  const item =
    key === undefined
      ? items.find((element) => element.getBoundingClientRect().bottom > top)
      : items.find((element) => element.dataset["messageId"] === key);
  const found = item?.dataset["messageId"];
  if (item === undefined || found === undefined) return undefined;
  return { atEnd, key: found, offset: item.getBoundingClientRect().top - top };
}

export type ChatScrollerRow = { key: string; content: ReactNode };

/**
 * The scrolling message list of a chat or transcript. It follows new content
 * while the reader is at the end, and shows a scroll-to-end button otherwise.
 */
export function ChatScroller({
  label,
  rows,
  empty,
  anchor,
  earlier,
}: {
  label: string;
  rows: ChatScrollerRow[];
  empty?: ReactNode;
  anchor?: ScrollAnchor | undefined;
  earlier?: { key: string; load: () => Promise<void> } | undefined;
}) {
  const { t } = useLingui();
  const viewport = useRef<HTMLDivElement>(null);
  const [earlierStatus, setEarlierStatus] = useState<
    "loaded" | "failed" | undefined
  >(undefined);
  const refocus = useRef(false);
  const complete = earlier === undefined;
  useEffect(() => {
    if (complete && refocus.current) viewport.current?.focus();
    refocus.current = false;
  }, [complete]);
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <KeepAnchor anchor={anchor} />
      <MessageScroller className="min-h-0 min-w-0 flex-1">
        <MessageScrollerViewport ref={viewport} aria-label={t`Messages`}>
          {earlier === undefined ? null : (
            <LoadEarlier
              pageKey={earlier.key}
              load={earlier.load}
              onStart={() => {
                setEarlierStatus(undefined);
              }}
              onSettled={(status, hadFocus) => {
                setEarlierStatus(status);
                refocus.current = hadFocus;
              }}
            />
          )}
          <div
            role="status"
            aria-label={t`Earlier messages`}
            className={cn(pageWidth, "text-sm text-muted-foreground")}
          >
            {earlierStatus === "failed" ? (
              <Trans>Earlier messages did not load. Try again.</Trans>
            ) : earlierStatus === "loaded" ? (
              <span className="sr-only">
                <Trans>Earlier messages loaded</Trans>
              </span>
            ) : null}
          </div>
          {rows.length === 0 && empty !== undefined ? (
            <div className={cn(pageWidth, "py-6")}>{empty}</div>
          ) : (
            <MessageScrollerContent
              role="list"
              aria-label={label}
              className={cn(pageWidth, "min-w-0 gap-4 pt-3 pb-6")}
            >
              {rows.map((row) => (
                <MessageScrollerItem
                  key={row.key}
                  messageId={row.key}
                  role="listitem"
                >
                  {row.content}
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          )}
        </MessageScrollerViewport>
        <MessageScrollerButton className="rounded-full shadow-md transition-[translate,scale,opacity,visibility] data-[active=false]:invisible">
          <ArrowDownIcon aria-hidden />
          <span className="sr-only">{t`Scroll to the latest message`}</span>
        </MessageScrollerButton>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function KeepAnchor({ anchor }: { anchor: ScrollAnchor | undefined }) {
  const { scrollToEnd } = useMessageScroller();
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (anchor === undefined) return;
    if (anchor.kind === "end") {
      scrollToEnd({ behavior: "auto" });
      return;
    }
    const root = marker.current?.parentElement;
    const viewport = root?.querySelector<HTMLElement>(VIEWPORT);
    const item = viewport?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(anchor.key)}"]`,
    );
    if (
      viewport === null ||
      viewport === undefined ||
      item === null ||
      item === undefined
    ) {
      return;
    }
    const offset =
      item.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    viewport.scrollTop += offset - anchor.offset;
  }, [anchor, scrollToEnd]);
  return <span ref={marker} hidden />;
}

function LoadEarlier({
  pageKey,
  load,
  onStart,
  onSettled,
}: {
  pageKey: string;
  load: () => Promise<void>;
  onStart: () => void;
  onSettled: (status: "loaded" | "failed", hadFocus: boolean) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [loading, startLoading] = useTransition();
  const run = () => {
    if (loading) return;
    onStart();
    startLoading(async () => {
      const status = await load().then(
        () => "loaded" as const,
        () => "failed" as const,
      );
      const hadFocus = row.current?.contains(document.activeElement) === true;
      onSettled(status, hadFocus);
    });
  };
  const onVisible = useEffectEvent(run);
  useEffect(() => {
    const element = row.current;
    if (element === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onVisible();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [pageKey]);
  return (
    <div ref={row} className={cn(pageWidth, "flex justify-center pt-6")}>
      <Button variant="ghost" size="sm" isPending={loading} onClick={run}>
        <Trans>Load earlier messages</Trans>
      </Button>
    </div>
  );
}
