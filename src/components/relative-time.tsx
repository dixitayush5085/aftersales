"use client";

import { useSyncExternalStore } from "react";
import { formatDate, formatRelative } from "@/lib/format";

const subscribe = () => () => {};

export function RelativeTime({ iso }: { iso: string | Date | null | undefined }) {
  const text = useSyncExternalStore(
    subscribe,
    () => formatRelative(iso) || formatDate(iso),
    () => formatDate(iso),
  );
  return <span suppressHydrationWarning>{text}</span>;
}
