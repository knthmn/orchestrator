import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowDownIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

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

export type ChatScrollerRow = { key: string; content: ReactNode };

/**
 * The scrolling message list of a chat or transcript. It follows new content
 * while the reader is at the end, and shows a scroll-to-end button otherwise.
 */
export function ChatScroller({
  label,
  rows,
  empty,
  scrollTo,
}: {
  label: string;
  rows: ChatScrollerRow[];
  empty?: ReactNode;
  scrollTo?: string | undefined;
}) {
  const { t } = useLingui();
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <ScrollToRow rowKey={scrollTo} />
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

function ScrollToRow({ rowKey }: { rowKey: string | undefined }) {
  const { scrollToMessage } = useMessageScroller();
  const done = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (rowKey === undefined || done.current === rowKey) return;
    if (scrollToMessage(rowKey, { align: "center" })) done.current = rowKey;
  }, [rowKey, scrollToMessage]);
  return null;
}
