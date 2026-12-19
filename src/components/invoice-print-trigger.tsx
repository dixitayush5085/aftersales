"use client";

import { useEffect } from "react";

/** Opens the browser print dialog so the invoice can be saved as a PDF. */
export function InvoicePrintTrigger({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => window.print(), 250);
    return () => window.clearTimeout(timer);
  }, [enabled]);
  return null;
}
