"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Printer } from "lucide-react";
import { voidInvoice } from "@/lib/actions/invoices";
import { Button } from "@/components/ui/button";

/** Toolbar above the invoice. Hidden when printing. */
export function InvoiceActions({
  id,
  backHref,
  canVoid,
  status,
}: {
  id: string;
  backHref: string;
  canVoid: boolean;
  status: "ISSUED" | "VOID";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="no-print mx-auto mb-4 flex w-[210mm] max-w-full flex-wrap items-center justify-between gap-2 px-2">
      <Button asChild variant="ghost" size="sm">
        <Link href={backHref}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
      </Button>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Download PDF / Print
        </Button>
        {canVoid && status === "ISSUED" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              const reason = window.prompt("Why is this invoice being voided? The number stays reserved.");
              if (!reason) return;
              start(async () => {
                try {
                  await voidInvoice(id, reason);
                  toast.success("Invoice voided");
                  router.refresh();
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Could not void");
                }
              });
            }}
          >
            Void invoice
          </Button>
        ) : null}
      </div>
    </div>
  );
}
