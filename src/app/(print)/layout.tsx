import type { ReactNode } from "react";

/** Chrome-free shell for printable documents (no sidebar, no top bar). */
export default function PrintLayout({ children }: { children: ReactNode }) {
  return <div className="print-shell min-h-screen bg-muted/60 py-6 print:py-0">{children}</div>;
}
