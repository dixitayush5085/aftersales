import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Download, FileText } from "lucide-react";
import { auth } from "@/lib/auth";
import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/pagination";
import { PeriodFilter } from "@/components/period-filter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { periodKey, resolvePeriod } from "@/lib/ist-date";
import { getInvoiceSummary, parseInvoiceStatus } from "@/lib/queries/invoices";
import { cn } from "@/lib/utils";

const STATUSES = [
  { value: "ISSUED", label: "Issued" },
  { value: "VOID", label: "Void" },
  { value: "ALL", label: "All" },
] as const;

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; status?: string; page?: string }>;
}) {
  await connection();
  const session = await auth();
  if (!session?.user) return null;
  if (session.user.role !== "ADMIN") redirect("/");

  const q = await searchParams;
  const period = resolvePeriod(q.period);
  const status = parseInvoiceStatus(q.status);
  const data = await getInvoiceSummary({ period, status }, Number(q.page || 1));
  const { totals } = data;
  const pk = periodKey(period);
  const href = (next: { status?: string; page?: number }) =>
    `/invoices?period=${pk}&status=${next.status ?? status}${next.page ? `&page=${next.page}` : ""}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Invoices</h1>
          <p className="text-sm text-muted-foreground">GST tax invoices by IST month. Totals count issued invoices only.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <a href={`/api/invoices/export?period=${pk}&status=${status}`}>
            <Download className="h-4 w-4" /> Export CSV (GSTR-1)
          </a>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodFilter basePath="/invoices" period={period} query={`&status=${status}`} />
        <div className="flex gap-1">
          {STATUSES.map((s) => (
            <Button key={s.value} asChild size="sm" variant={status === s.value ? "default" : "outline"}>
              <Link href={href({ status: s.value })}>{s.label}</Link>
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" data-testid="invoice-totals">
        <Stat label="Invoices issued" value={String(totals.issuedCount)} sub={totals.voidCount ? `${totals.voidCount} void` : "none void"} />
        <Stat label="Taxable value" value={inr(totals.taxable)} />
        <Stat label="CGST" value={inr(totals.cgst)} />
        <Stat label="SGST" value={inr(totals.sgst)} />
        <Stat label="IGST" value={inr(totals.igst)} />
        <Stat label="Gross invoiced" value={inr(totals.gross)} />
      </div>

      {data.rows.length === 0 ? (
        <EmptyState icon={FileText} title="No invoices" description="Nothing matches this month and status." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Taxable</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>
                      <Link href={`/invoices/${inv.id}`} className={cn("font-medium text-primary", inv.status === "VOID" && "line-through opacity-60")}>
                        {inv.number}
                      </Link>
                    </TableCell>
                    <TableCell>{formatDate(inv.invoiceDate)}</TableCell>
                    <TableCell>
                      <Link href={`/clients/${inv.clientId}/payments`} className="hover:text-primary">
                        {inv.recipient.brandOrCompanyName || inv.recipient.clientName}
                      </Link>
                      {inv.recipient.recipientGstin ? <p className="text-xs text-muted-foreground">{inv.recipient.recipientGstin}</p> : null}
                    </TableCell>
                    <TableCell>
                      {inv.gstRate > 0 ? `${inv.supplyType} · ${inv.isInterState ? "IGST" : "CGST+SGST"}` : `${inv.supplyType} · No GST`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{inr(inv.subTotal)}</TableCell>
                    <TableCell className="text-right tabular-nums">{inr(inv.totalTax)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{inr(inv.grandTotal)}</TableCell>
                    <TableCell>
                      <Badge variant={inv.status === "ISSUED" ? "success" : "destructive"}>{inv.status === "ISSUED" ? "Issued" : "Void"}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <Pagination page={data.page} pageCount={data.pageCount} hrefFor={(p) => href({ page: p })} />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-lg font-semibold tabular-nums">{value}</p>
        {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
      </CardContent>
    </Card>
  );
}
