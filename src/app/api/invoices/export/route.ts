import { auth } from "@/lib/auth";
import { invoicesToCsv } from "@/lib/invoice-csv";
import { periodKey, resolvePeriod } from "@/lib/ist-date";
import { listInvoicesForExport, parseInvoiceStatus } from "@/lib/queries/invoices";
import { normalizeRole } from "@/types";

/** GSTR-1 reconciliation export. Admin only. ?period=YYYY-MM|all&status=ISSUED|VOID|ALL */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (normalizeRole(session.user.role) !== "ADMIN") return Response.json({ error: "Forbidden" }, { status: 403 });

  const url = new URL(req.url);
  const period = resolvePeriod(url.searchParams.get("period"));
  const status = parseInvoiceStatus(url.searchParams.get("status"));
  const rows = await listInvoicesForExport({ period, status });
  const name = `invoices_${periodKey(period)}_${status.toLowerCase()}.csv`;
  return new Response(invoicesToCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
