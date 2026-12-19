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
import { DraftNumberInput } from "@/components/draft-number-input";
import { GST_STATES, gstinError, gstinState, normalizeGstin } from "@/lib/gst-states";
import { draftNumber, nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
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

export type InvoiceSale = {
  saleGroupId: string;
  soldAt: string;
  gstRate: number;
  lines: { description: string; sacCode: string; quantity: number; rate: number; discount: number }[];
};

type Line = { id: string; description: string; sacCode: string; quantity: string; rate: string; discount: string };

const money2 = (n: number) => (Math.round(n * 100) / 100).toString();
const newLine = (partial: Partial<Line> = {}): Line => ({
  id: crypto.randomUUID(),
  description: "",
  sacCode: "",
  quantity: "1",
  rate: "",
  discount: "",
  ...partial,
});

export function InvoiceDialog({
  clientId,
  ctx,
  payment,
  sale,
  label,
  variant = "outline",
}: {
  clientId: string;
  ctx: InvoiceContext;
  payment?: InvoicePayment | null;
  sale?: InvoiceSale | null;
  label: string;
  variant?: "outline" | "default" | "ghost";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const c = ctx.client;

  const initial = useMemo(() => {
    const rate = sale ? sale.gstRate : payment ? payment.gstRate : c.gstRate ?? 18;
    let taxable: number;
    if (payment) {
      taxable = payment.gstTreatment === "included" ? payment.taxableAmount : payment.amount;
    } else {
      taxable = rate > 0 ? Math.round((c.salesAmount * 10000) / (100 + rate)) / 100 : c.salesAmount;
    }
    const gstRate = String((GST_RATE_OPTIONS as readonly number[]).includes(rate) ? rate : 18);
    const lines: Line[] = sale?.lines.length
      ? sale.lines.map((line) =>
          newLine({
            description: line.description,
            sacCode: line.sacCode || ctx.defaultSac,
            quantity: String(line.quantity || 1),
            rate: money2(line.rate),
            discount: line.discount ? money2(line.discount) : "",
          }),
        )
      : [
          newLine({
            description: c.serviceLabel,
            sacCode: ctx.defaultSac,
            quantity: "1",
            rate: taxable > 0 ? money2(taxable) : "",
            discount: "",
          }),
        ];
    return { gstRate, lines };
  }, [payment, sale, c, ctx.defaultSac]);

  const [name, setName] = useState(c.name);
  const [brand, setBrand] = useState(c.companyName);
  const [address, setAddress] = useState(c.address);
  const [gstin, setGstin] = useState(c.gstin);
  const [pos, setPos] = useState(c.stateCode);
  const [gstRate, setGstRate] = useState(initial.gstRate);
  const [lines, setLines] = useState<Line[]>(initial.lines);
  const [notes, setNotes] = useState("");
  const [attempted, setAttempted] = useState(false);

  function resetForm() {
    setName(c.name);
    setBrand(c.companyName);
    setAddress(c.address);
    setGstin(c.gstin);
    setPos(c.stateCode);
    setGstRate(initial.gstRate);
    setLines(initial.lines.map((line) => ({ ...line, id: crypto.randomUUID() })));
    setNotes(
      payment
        ? `Against payment received on ${new Date(payment.paidAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`
        : sale
          ? `Against sale on ${new Date(sale.soldAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`
          : "",
    );
    setAttempted(false);
  }

  const isInterState = Boolean(pos) && pos !== ctx.supplierStateCode;
  const calc = useMemo(
    () =>
      computeInvoice({
        items: lines.map((l) => ({
          description: l.description,
          sacCode: l.sacCode,
          quantity: draftNumber(l.quantity),
          rate: draftNumber(l.rate),
          discount: draftNumber(l.discount),
        })),
        gstRate: Number(gstRate),
        isInterState,
        roundOff: true,
      }),
    [lines, gstRate, isInterState],
  );
  const gstinProblem = gstin.trim() ? gstinError(gstin) : null;
  const addressProblem = !address.trim() ? "Billing address is required." : null;
  const posProblem = !pos ? "Choose the place of supply." : null;
  const lineProblems = lines.map((line, index) => {
    const issues: string[] = [];
    if (!line.description.trim()) issues.push("description");
    if (!/^\d{4,8}$/.test(line.sacCode.trim())) issues.push("SAC / HSN");
    if (!(Number(line.quantity) > 0)) issues.push("quantity");
    if (!(Number(line.rate) >= 0) || line.rate === "") issues.push("rate");
    const discount = draftNumber(line.discount);
    if (discount < 0 || discount > Number(line.rate) * Number(line.quantity) + 0.001) issues.push("discount");
    return issues.length ? `Line ${index + 1}: enter ${issues.join(", ")}` : null;
  });
  const setLine = (id: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  function onGstinChange(value: string) {
    setGstin(value.toUpperCase());
    const g = normalizeGstin(value);
    if (g.length >= 2 && GST_STATES.some((s) => s.code === gstinState(g))) setPos(gstinState(g));
  }

  function submit() {
    setAttempted(true);
    if (ctx.configError || gstinProblem || addressProblem || posProblem || lineProblems.some(Boolean) || calc.grandTotal <= 0) {
      toast.error("Fix the highlighted invoice fields before issuing");
      return;
    }
    start(async () => {
      try {
        const result = await issueInvoice(clientId, {
          paymentId: payment?.id ?? null,
          saleGroupId: sale?.saleGroupId ?? null,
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
            discount: draftNumber(l.discount),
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
      <Button
        type="button"
        size="sm"
        variant={variant}
        onClick={() => {
          resetForm();
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) resetForm();
          setOpen(next);
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Generate GST tax invoice</DialogTitle>
            <DialogDescription>
              {sale ? "For this sale. " : payment ? "For this payment. " : "For the client contract. "}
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
              {attempted && addressProblem ? (
                <p className="text-xs text-destructive">
                  {addressProblem} Add it on the client Overview, or complete seller details in{" "}
                  {ctx.isAdmin ? (
                    <Link href="/admin/billing" className="underline">
                      Billing settings
                    </Link>
                  ) : (
                    "Billing settings"
                  )}
                  .
                </p>
              ) : null}
            </div>
            <div className="space-y-1">
              <Label>Recipient GSTIN (blank = B2C)</Label>
              <Input value={gstin} maxLength={15} onChange={(e) => onGstinChange(e.target.value)} placeholder="Optional" />
              {gstinProblem ? <p className="text-xs text-destructive">{gstinProblem}</p> : null}
            </div>
            <div className="space-y-1">
              <Label>Place of supply</Label>
              <select value={pos} onChange={(e) => setPos(e.target.value)} className={nativeSelectClass} style={nativeSelectStyle}>
                <option value="">Select place of supply</option>
                {GST_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
              {attempted && posProblem ? (
                <p className="text-xs text-destructive">
                  {posProblem} Set the client state on Overview if it is missing.
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Line items</Label>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setLines((ls) => [...ls, newLine({ sacCode: ctx.defaultSac })])}
                disabled={lines.length >= 20}
              >
                <Plus className="h-4 w-4" /> Add line
              </Button>
            </div>
            <div className="hidden gap-2 px-3 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1.5fr)_7.5rem_6.5rem_8.5rem_7.5rem_2.75rem]">
              <span>Description</span>
              <span>HSN / SAC</span>
              <span>Qty (units)</span>
              <span>Rate (₹ excl. GST)</span>
              <span>Discount (₹)</span>
              <span className="sr-only">Remove</span>
            </div>
            {lines.map((l, i) => (
              <div key={l.id} className="space-y-1">
                <div className="grid gap-2 rounded-xl border bg-background/70 p-3 sm:grid-cols-[minmax(0,1.5fr)_7.5rem_6.5rem_8.5rem_7.5rem_2.75rem]">
                  <div className="space-y-1">
                    <Label className="sm:sr-only">Description</Label>
                    <Input aria-label="Description" placeholder="Service description" value={l.description} onChange={(e) => setLine(l.id, { description: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="sm:sr-only">HSN / SAC</Label>
                    <Input aria-label="HSN or SAC" placeholder="HSN / SAC" value={l.sacCode} onChange={(e) => setLine(l.id, { sacCode: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="sm:sr-only">Qty (units)</Label>
                    <Input aria-label="Quantity in units" type="number" min="0" step="any" placeholder="1" value={l.quantity} onChange={(e) => setLine(l.id, { quantity: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="sm:sr-only">Rate (₹ excl. GST)</Label>
                    <Input aria-label="Rate in rupees excluding GST" type="number" min="0" step="0.01" placeholder="0.00" value={l.rate} onChange={(e) => setLine(l.id, { rate: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="sm:sr-only">Discount (₹)</Label>
                    <DraftNumberInput aria-label="Discount in rupees" min={0} step="0.01" value={l.discount} onValueChange={(discount) => setLine(l.id, { discount })} />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label="Remove line"
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => (ls.length === 1 ? ls : ls.filter((line) => line.id !== l.id)))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {attempted && lineProblems[i] ? <p className="text-xs text-destructive">{lineProblems[i]}</p> : null}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Rate is per unit, excluding GST. Leave discount blank for ₹0.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
            <div className="space-y-1">
              <Label>GST rate</Label>
              <select value={gstRate} onChange={(e) => setGstRate(e.target.value)} className={nativeSelectClass} style={nativeSelectStyle}>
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
              {Number(gstRate) > 0
                ? `${isInterState ? "Inter-state supply · IGST" : "Intra-state supply · CGST + SGST"} · ${gin(gstin)}`
                : `No GST · ${gin(gstin)}`}
            </p>
            <Row label="Taxable value" value={formatInr2(calc.subTotal)} />
            {Number(gstRate) > 0 ? (
              isInterState ? (
                <Row label={`IGST ${calc.igstRate}%`} value={formatInr2(calc.igstAmount)} />
              ) : (
                <>
                  <Row label={`CGST ${calc.cgstRate}%`} value={formatInr2(calc.cgstAmount)} />
                  <Row label={`SGST ${calc.sgstRate}%`} value={formatInr2(calc.sgstAmount)} />
                </>
              )
            ) : (
              <Row label="GST" value="No GST" />
            )}
            {calc.roundOff !== 0 ? <Row label="Round off" value={formatInr2(calc.roundOff)} /> : null}
            <Row label="Invoice total" value={formatInr2(calc.grandTotal)} strong />
            <p className="mt-1 text-xs text-muted-foreground">{calc.amountInWords}</p>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={pending}>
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
