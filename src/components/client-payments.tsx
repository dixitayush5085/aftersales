"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { recordPayment, voidPayment } from "@/lib/actions/payments";
import { PaymentStatusBadge } from "@/components/payment-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatInr } from "@/lib/format";
import { nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
import { istDateKey } from "@/lib/ist-date";
import {
  GST_RATE_OPTIONS,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  type GstTreatment,
  type PaymentMode,
} from "@/types";
import type { listClientPayments } from "@/lib/queries/payments";
import type { InvoiceView } from "@/lib/queries/invoices";
import { InvoiceDialog, type InvoiceContext } from "@/components/invoice-dialog";
import Link from "next/link";

type Data = Awaited<ReturnType<typeof listClientPayments>>;


export function ClientPayments({
  clientId,
  data,
  canVoid,
  invoices,
  invoiceCtx,
}: {
  clientId: string;
  data: Data;
  canVoid: boolean;
  invoices: InvoiceView[];
  invoiceCtx: InvoiceContext;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [formKey, setFormKey] = useState(0);
  const summary = data.summary;
  const defaultRate = summary?.gstRate ?? null;
  const [amount, setAmount] = useState("");
  const [treatment, setTreatment] = useState<GstTreatment>(defaultRate ? "included" : "none");
  const [rate, setRate] = useState<string>(String(defaultRate ?? 18));

  if (!summary) return null;

  const fill = (value: number) => setAmount(value > 0 ? String(value) : "");
  const preview = (() => {
    const gross = Number(amount);
    const r = Number(rate);
    if (!(gross > 0) || treatment !== "included" || !(r > 0)) return null;
    const taxable = Math.round((gross * 10000) / (100 + r)) / 100;
    return { taxable, gst: Math.round((gross - taxable) * 100) / 100 };
  })();

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-4">
        <Stat label="Contract total" value={formatInr(summary.total)}>
          {summary.gstRate ? (
            <p className="text-xs text-muted-foreground">
              {formatInr(summary.contract.taxable)} + GST {summary.gstRate}% {formatInr(summary.contract.gst)}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">GST rate not set for this client</p>
          )}
        </Stat>
        {data.restricted ? (
          <Stat label="Period" value="Current month (IST)">
            <p className="text-xs text-muted-foreground">{data.periodLabel}</p>
          </Stat>
        ) : (
          <Stat label="Paid so far" value={formatInr(summary.paid)}>
            <p className="text-xs text-muted-foreground">
              {summary.count} {summary.count === 1 ? "payment" : "payments"}
              {summary.gstPaid > 0 ? ` · GST ${formatInr(summary.gstPaid)}` : ""}
            </p>
          </Stat>
        )}
        <Stat label="Pending" value={formatInr(summary.pending)}>
          <PaymentStatusBadge status={summary.status} pending={summary.pending} />
          {summary.status === "partial" || summary.status === "unpaid" ? (
            <p className="text-xs font-medium text-warning">
              {summary.status === "partial" ? "Partly paid" : "Unpaid"} · balance still due
            </p>
          ) : null}
        </Stat>
        <Stat label={`Collected in ${data.periodLabel}`} value={formatInr(data.periodCollected)}>
          <p className="text-xs text-muted-foreground">
            {data.periodGst > 0 ? `incl. GST ${formatInr(data.periodGst)}` : "IST calendar month"}
          </p>
        </Stat>
      </div>

      {summary.total > 0 ? (
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-poster-viridian" style={{ width: `${summary.percentPaid}%` }} />
        </div>
      ) : null}
      {summary.total <= 0 ? (
        <p className="text-sm text-muted-foreground">
          This client has no contract amount from LMS, so a pending balance cannot be calculated. Payments are still recorded.
        </p>
      ) : null}
      {!data.restricted && summary.overpaid > 0 ? (
        <p className="text-sm text-warning">Payments exceed the contract by {formatInr(summary.overpaid)}.</p>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">GST invoices</CardTitle>
          {invoiceCtx.canIssue ? (
            <InvoiceDialog clientId={clientId} ctx={invoiceCtx} label="Generate GST invoice" variant="default" />
          ) : null}
        </CardHeader>
        <CardContent className="space-y-2">
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No invoices{data.restricted ? " this month" : " yet"}. {invoiceCtx.canIssue ? "Generate one for the whole contract here, or for a single payment below." : ""}
            </p>
          ) : (
            invoices.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background/70 px-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <Link href={`/invoices/${inv.id}`} className={`font-medium text-primary ${inv.status === "VOID" ? "line-through opacity-60" : ""}`}>
                    View Invoice {inv.number}
                  </Link>
                  {inv.status === "ISSUED" ? (
                    <Link href={`/invoices/${inv.id}?print=1`} className="text-xs font-medium text-primary">
                      Download PDF
                    </Link>
                  ) : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(inv.invoiceDate)} · {inv.supplyType}
                  {inv.paymentId ? " · against payment" : ""}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {formatInr(inv.grandTotal)}
                  {inv.gstRate === 0 ? <Badge variant="muted">No GST</Badge> : <Badge variant="info">GST {inv.gstRate}%</Badge>}
                  {inv.status === "ISSUED" ? (
                    <Badge variant={inv.balanceDue > 0 ? "warning" : "success"}>
                      {inv.balanceDue > 0 ? `Due ${formatInr(inv.balanceDue)}` : "Paid"}
                    </Badge>
                  ) : null}
                  <Badge variant={inv.status === "ISSUED" ? "success" : "destructive"}>{inv.status === "ISSUED" ? "Issued" : "Void"}</Badge>
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Record a payment</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              key={formKey}
              className="space-y-3"
              action={(formData) => {
                start(async () => {
                  try {
                    const file = formData.get("proof");
                    if (!(file instanceof File) || !file.size) {
                      toast.error("Payment proof is required");
                      return;
                    }
                    const upload = new FormData();
                    upload.set("clientId", clientId);
                    upload.set("file", file);
                    const res = await fetch("/api/uploads", { method: "POST", body: upload });
                    const body = (await res.json()) as { url?: string; error?: string };
                    if (!res.ok || !body.url) {
                      toast.error(body.error || "Upload failed");
                      return;
                    }
                    const proofUrl = body.url;
                    await recordPayment(clientId, {
                      amount: Number(amount),
                      paidOn: String(formData.get("paidOn") ?? ""),
                      mode: String(formData.get("mode") ?? "other") as PaymentMode,
                      gstTreatment: treatment,
                      gstRate: treatment === "included" ? Number(rate) : null,
                      reference: String(formData.get("reference") ?? ""),
                      notes: String(formData.get("notes") ?? ""),
                      proofUrl,
                    });
                    setAmount("");
                    setFormKey((k) => k + 1);
                    router.refresh();
                    toast.success("Payment recorded");
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Could not record payment");
                  }
                });
              }}
            >
              <div className="space-y-1">
                <Label>Amount received (₹)</Label>
                <Input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
                {summary.pending > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="button" size="sm" variant="outline" onClick={() => fill(summary.pending)}>
                      Full pending {formatInr(summary.pending)}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => fill(Math.round(summary.pending * 50) / 100)}
                    >
                      Half
                    </Button>
                  </div>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Paid on (IST)</Label>
                  <Input name="paidOn" type="date" defaultValue={istDateKey()} max={istDateKey()} required />
                </div>
                <div className="space-y-1">
                  <Label>Mode</Label>
                  <select name="mode" defaultValue="upi" className={nativeSelectClass} style={nativeSelectStyle}>
                    {PAYMENT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {PAYMENT_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>GST</Label>
                  <select
                    value={treatment}
                    onChange={(e) => setTreatment(e.target.value as GstTreatment)}
                    className={nativeSelectClass}
                    style={nativeSelectStyle}
                  >
                    <option value="none">No GST</option>
                    <option value="included">GST included</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>GST rate (%)</Label>
                  <select
                    value={rate}
                    disabled={treatment !== "included"}
                    onChange={(e) => setRate(e.target.value)}
                    className={nativeSelectClass}
                    style={nativeSelectStyle}
                  >
                    {[...new Set([...GST_RATE_OPTIONS, ...(defaultRate != null ? [defaultRate] : [])])]
                      .filter((r) => r > 0)
                      .sort((a, b) => a - b)
                      .map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              {preview ? (
                <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                  Taxable {formatInr(preview.taxable)} + GST {formatInr(preview.gst)}
                </p>
              ) : null}
              <div className="space-y-1">
                <Label>Transaction ID</Label>
                <Input name="reference" placeholder="UPI, bank, cheque, or cash receipt ID" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="payment-note">Note (optional)</Label>
                <Input id="payment-note" name="notes" placeholder="Installment 2 of 3" />
              </div>
              <div className="space-y-1">
                <Label>Payment proof</Label>
                <Input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
              </div>
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? "Saving…" : "Record payment"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">
              Payment history · {data.restricted ? "Current month (IST) · " : ""}
              {data.periodLabel}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.entries.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments in this period.</p>
            ) : (
              data.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border bg-background/70 px-3 py-2 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={entry.voided ? "font-medium tabular-nums line-through opacity-60" : "font-medium tabular-nums"}>
                      {formatInr(entry.amount)}
                    </p>
                    <div className="flex items-center gap-2">
                      {entry.voided ? <Badge variant="destructive">Voided</Badge> : null}
                      <p className="text-xs text-muted-foreground">{formatDate(entry.paidAt)}</p>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[
                      PAYMENT_MODE_LABELS[entry.mode],
                      entry.gstAmount > 0
                        ? `Taxable ${formatInr(entry.taxableAmount)} + GST ${entry.gstRate}% ${formatInr(entry.gstAmount)}`
                        : "No GST",
                      entry.reference ? `Transaction ID ${entry.reference}` : "",
                      `by ${entry.recordedBy}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {entry.notes ? <p className="text-xs">{entry.notes}</p> : null}
                  {entry.voided ? (
                    <p className="text-xs text-destructive">
                      Voided{entry.voidedBy ? ` by ${entry.voidedBy}` : ""}: {entry.voidReason}
                    </p>
                  ) : null}
                  <div className="flex items-center gap-3">
                    {entry.proofUrl ? (
                      <a href={entry.proofUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary">
                        View proof
                      </a>
                    ) : null}
                    {(() => {
                      const active = invoices.find((i) => i.paymentId === entry.id && i.status === "ISSUED");
                      if (active) {
                        return (
                          <>
                            <Link href={`/invoices/${active.id}`} className="text-xs font-medium text-primary">
                              View Invoice {active.number}
                            </Link>
                            <Link href={`/invoices/${active.id}?print=1`} className="text-xs font-medium text-primary">
                              Download PDF
                            </Link>
                          </>
                        );
                      }
                      if (!invoiceCtx.canIssue || entry.voided) return null;
                      return (
                        <InvoiceDialog
                          clientId={clientId}
                          ctx={invoiceCtx}
                          label="Generate GST invoice"
                          variant="ghost"
                          payment={{
                            id: entry.id,
                            amount: entry.amount,
                            taxableAmount: entry.taxableAmount,
                            gstRate: entry.gstRate,
                            gstTreatment: entry.gstTreatment,
                            paidAt: entry.paidAt,
                          }}
                        />
                      );
                    })()}
                    {canVoid && !entry.voided ? (
                      <button
                        type="button"
                        className="text-xs font-medium text-destructive"
                        disabled={pending}
                        onClick={() => {
                          const reason = window.prompt("Why is this payment being voided?");
                          if (!reason) return;
                          start(async () => {
                            try {
                              await voidPayment(entry.id, reason);
                              router.refresh();
                              toast.success("Payment voided");
                            } catch (error) {
                              toast.error(error instanceof Error ? error.message : "Could not void");
                            }
                          });
                        }}
                      >
                        Void
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{value}</p>
        {children}
      </CardContent>
    </Card>
  );
}
