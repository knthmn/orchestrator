import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowDownIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

import { pageWidth } from "@/components/page/Page";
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
}: {
  label: string;
  rows: ChatScrollerRow[];
  empty?: ReactNode;
  anchor?: ScrollAnchor | undefined;
}) {
  const { t } = useLingui();
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <KeepAnchor anchor={anchor} />
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport aria-label={t`Messages`}>
          {rows.length === 0 && empty !== undefined ? (
            <div className={cn(pageWidth, "py-6")}>{empty}</div>
          ) : (
            <MessageScrollerContent
              role="list"
              aria-label={label}
              className={cn(pageWidth, "gap-4 py-6")}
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
