import { Badge } from "@/components/ui/badge";
import { formatInr } from "@/lib/format";
import { PAYMENT_STATUS_LABELS, type PaymentStatus } from "@/types";

const VARIANT = {
  unpaid: "destructive",
  partial: "warning",
  paid: "success",
  overpaid: "info",
} as const;

/** Status pill. `pending` adds the outstanding balance for unpaid / partly paid clients. */
export function PaymentStatusBadge({ status, pending }: { status: PaymentStatus; pending?: number }) {
  const showPending = (status === "unpaid" || status === "partial") && pending != null && pending > 0;
  return (
    <Badge variant={VARIANT[status]}>
      {PAYMENT_STATUS_LABELS[status]}
      {showPending ? ` · ${formatInr(pending)} pending` : ""}
    </Badge>
  );
}
