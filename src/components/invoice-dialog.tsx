"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { issueInvoice } from "@/lib/actions/invoices";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { GST_STATES, gstinError, gstinState, normalizeGstin } from "@/lib/gst-states";
import { computeInvoice } from "@/lib/invoice-math";

import { GST_RATE_OPTIONS } from "@/types";

export type InvoiceContext = {
  canIssue: boolean;
  isAdmin: boolean;
  /** Why issuing is blocked until Admin finishes Billing settings, or null. */
  configError: string | null;
  supplierStateCode: string;
  supplierStateName: string;
  defaultSac: string;
  client: {
    name: string;
    companyName: string;
    address: string;
    gstin: string;
    stateCode: string;
    /** Rupees, GST-inclusive contract value. */
    salesAmount: number;
    gstRate: number | null;
    serviceLabel: string;
  };
};

export type InvoicePayment = {
  id: string;
  amount: number;
  taxableAmount: number;
  gstRate: number;
  gstTreatment: string;
  paidAt: string;
};

type Line = { description: string; sacCode: string; quantity: string; rate: string; discount: string };

const selectClass = "flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm";
const money2 = (n: number) => (Math.round(n * 100) / 100).toString();

export function InvoiceDialog({
  clientId,
  ctx,
  payment,
  label,
  variant = "outline",
}: {
  clientId: string;
  ctx: InvoiceContext;
  payment?: InvoicePayment | null;
  label: string;
  variant?: "outline" | "default" | "ghost";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const c = ctx.client;

  const initial = useMemo(() => {
    const rate = payment ? payment.gstRate : c.gstRate ?? 18;
    let taxable: number;
    if (payment) {
      taxable = payment.gstTreatment === "included" ? payment.taxableAmount : payment.amount;
    } else {
      taxable = rate > 0 ? Math.round((c.salesAmount * 10000) / (100 + rate)) / 100 : c.salesAmount;
    }
    return {
      gstRate: String(GST_RATE_OPTIONS.includes(rate as never) ? rate : 18),
      line: {
        description: c.serviceLabel,
        sacCode: ctx.defaultSac,
        quantity: "1",
        rate: taxable > 0 ? money2(taxable) : "",
        discount: "0",
      } as Line,
    };
  }, [payment, c, ctx.defaultSac]);

  const [name, setName] = useState(c.name);
  const [brand, setBrand] = useState(c.companyName);
  const [address, setAddress] = useState(c.address);
  const [gstin, setGstin] = useState(c.gstin);
  const [pos, setPos] = useState(c.stateCode || ctx.supplierStateCode);
  const [gstRate, setGstRate] = useState(initial.gstRate);
  const [lines, setLines] = useState<Line[]>([initial.line]);
  const [notes, setNotes] = useState(payment ? `Against payment received on ${new Date(payment.paidAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` : "");

  const isInterState = pos !== ctx.supplierStateCode;
  const calc = useMemo(
    () =>
      computeInvoice({
        items: lines.map((l) => ({
          description: l.description,
          sacCode: l.sacCode,
          quantity: Number(l.quantity) || 0,
          rate: Number(l.rate) || 0,
          discount: Number(l.discount) || 0,
        })),
        gstRate: Number(gstRate),
        isInterState,
        roundOff: true,
      }),
    [lines, gstRate, isInterState],
  );
  const gstinProblem = gstin.trim() ? gstinError(gstin) : null;
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  function onGstinChange(value: string) {
    setGstin(value.toUpperCase());
    const g = normalizeGstin(value);
    if (g.length >= 2 && GST_STATES.some((s) => s.code === gstinState(g))) setPos(gstinState(g));
  }

  function submit() {
    start(async () => {
      try {
        const result = await issueInvoice(clientId, {
          paymentId: payment?.id ?? null,
          recipient: {
            clientName: name,
            brandOrCompanyName: brand,
            billingAddress: address,
            recipientGstin: gstin,
            placeOfSupplyStateCode: pos,
          },
          gstRate: Number(gstRate),
          items: lines.map((l) => ({
            description: l.description,
            sacCode: l.sacCode,
            quantity: Number(l.quantity),
            rate: Number(l.rate),
            discount: Number(l.discount) || 0,
          })),
          notes,
        });
        toast.success(`Invoice ${result.number} issued`);
        setOpen(false);
        router.push(`/invoices/${result.id}`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not issue the invoice");
      }
    });
  }

  return (
    <>
      <Button type="button" size="sm" variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Generate GST tax invoice</DialogTitle>
            <DialogDescription>
              {payment ? "For this payment. " : "For the client contract. "}
              Supplier state: {ctx.supplierStateName || "not set"} ({ctx.supplierStateCode || "—"}). Details are frozen once issued.
            </DialogDescription>
          </DialogHeader>

          {ctx.configError ? (
            <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
              {ctx.configError}.{" "}
              {ctx.isAdmin ? (
                <Link href="/admin/billing" className="font-medium underline">
                  Open Billing settings
                </Link>
              ) : (
                "Ask an Admin to complete Billing settings."
              )}{" "}
              You can still preview the tax breakdown.
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Client name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Brand / company name</Label>
              <Input value={brand} onChange={(e) => setBrand(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>Billing address</Label>
              <Textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Recipient GSTIN (blank = B2C)</Label>
              <Input value={gstin} maxLength={15} onChange={(e) => onGstinChange(e.target.value)} placeholder="Optional" />
              {gstinProblem ? <p className="text-xs text-destructive">{gstinProblem}</p> : null}
            </div>
            <div className="space-y-1">
              <Label>Place of supply</Label>
              <select value={pos} onChange={(e) => setPos(e.target.value)} className={selectClass}>
                {GST_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Line items</Label>
              <Button type="button" size="sm" variant="ghost" onClick={() => setLines((ls) => [...ls, { ...initial.line, description: "", rate: "", quantity: "1" }])} disabled={lines.length >= 20}>
                <Plus className="h-4 w-4" /> Add line
              </Button>
            </div>
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 rounded-xl border bg-background/70 p-3 sm:grid-cols-[1fr_90px_70px_110px_90px_auto]">
                <Input aria-label="Description" placeholder="Service description" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                <Input aria-label="SAC" placeholder="SAC" value={l.sacCode} onChange={(e) => setLine(i, { sacCode: e.target.value })} />
                <Input aria-label="Quantity" type="number" min="0" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                <Input aria-label="Rate (excl. GST)" type="number" min="0" step="0.01" placeholder="Rate" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} />
                <Input aria-label="Discount" type="number" min="0" step="0.01" placeholder="Discount" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} />
                <Button type="button" size="sm" variant="ghost" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Rate is per unit, excluding GST. Columns: description, SAC, qty, rate, discount.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
            <div className="space-y-1">
              <Label>GST rate</Label>
              <select value={gstRate} onChange={(e) => setGstRate(e.target.value)} className={selectClass}>
                {GST_RATE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}%
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </div>
          </div>

          <div className="rounded-xl border bg-muted/50 p-3 text-sm" data-testid="invoice-preview">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {isInterState ? "Inter-state supply · IGST" : "Intra-state supply · CGST + SGST"} · {gin(gstin)}
            </p>
            <Row label="Taxable value" value={formatInr2(calc.subTotal)} />
            {isInterState ? (
              <Row label={`IGST ${calc.igstRate}%`} value={formatInr2(calc.igstAmount)} />
            ) : (
              <>
                <Row label={`CGST ${calc.cgstRate}%`} value={formatInr2(calc.cgstAmount)} />
                <Row label={`SGST ${calc.sgstRate}%`} value={formatInr2(calc.sgstAmount)} />
              </>
            )}
            {calc.roundOff !== 0 ? <Row label="Round off" value={formatInr2(calc.roundOff)} /> : null}
            <Row label="Invoice total" value={formatInr2(calc.grandTotal)} strong />
            <p className="mt-1 text-xs text-muted-foreground">{calc.amountInWords}</p>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={pending || Boolean(ctx.configError) || Boolean(gstinProblem) || calc.grandTotal <= 0}>
              {pending ? "Issuing…" : "Issue invoice"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const gin = (g: string) => (g.trim() ? "B2B" : "B2C");
const formatInr2 = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between py-0.5 tabular-nums ${strong ? "border-t pt-1 font-semibold" : ""}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
