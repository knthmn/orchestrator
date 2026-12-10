import { useCallback, useSyncExternalStore } from "react";

import {
  type ViewLevel,
  ViewLevel as ViewLevelSchema,
} from "@/definitions/agent.defn";

const PREFIX = "agent-chat:view:v1:";
const EVENT = "agent-chat-view-level";

function read(key: string): ViewLevel | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const parsed = ViewLevelSchema.safeParse(window.localStorage.getItem(key));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, level: ViewLevel | undefined): void {
  try {
    if (level === undefined) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, level);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function useViewLevel(
  deskKey: string,
  defaultLevel: ViewLevel,
): {
  level: ViewLevel;
  chosen: boolean;
  choose: (level: ViewLevel) => void;
  reset: () => void;
} {
  const key = `${PREFIX}${deskKey}`;
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => undefined,
  );
  const choose = useCallback(
    (level: ViewLevel) => {
      write(key, level);
    },
    [key],
  );
  const reset = useCallback(() => {
    write(key, undefined);
  }, [key]);
  return {
    level: stored ?? defaultLevel,
    chosen: stored !== undefined,
    choose,
    reset,
  };
}
