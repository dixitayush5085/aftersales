"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { logClientSale } from "@/lib/actions/clients";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatInr } from "@/lib/format";
import { ROLE_LABELS } from "@/types";
import type { listClientSales } from "@/lib/queries/clients";
import type { SellableItem } from "@/lib/queries/inventory";
import { DraftNumberInput } from "@/components/draft-number-input";
import { lineDiscountPaise, linePricing } from "@/lib/inventory-math";
import { nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
import { fromPaise, toPaise } from "@/lib/payments-math";
import type { Role } from "@/types";
import { SideDrawer } from "@/components/side-drawer";
import { InvoiceDialog, type InvoiceContext } from "@/components/invoice-dialog";

type Sales = Awaited<ReturnType<typeof listClientSales>>;
type SaleDay = Sales["entries"][number];
type SaleGroup = SaleDay["groups"][number];

type Draft = {
  key: string;
  itemId: string;
  units: string;
  priceText: string;
  discountText: string;
  discountMode: "amount" | "percent";
  gstOn: boolean;
};

const blank = (): Draft => ({
  key: crypto.randomUUID(),
  itemId: "",
  units: "",
  priceText: "",
  discountText: "",
  discountMode: "amount",
  gstOn: true,
});

export function ClientSales({
  clientId,
  sales,
  items = [],
  invoiceCtx,
  role,
}: {
  clientId: string;
  sales: Sales;
  items?: SellableItem[];
  invoiceCtx: InvoiceContext;
  role: Role;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [lines, setLines] = useState<Draft[]>([blank()]);
  const [openSale, setOpenSale] = useState<SaleDay | null>(null);

  const priced = useMemo(
    () =>
      lines.map((line) => {
        const item = items.find((entry) => entry.id === line.itemId) ?? null;
        const priceValue = item ? String(item.basePrice) : line.priceText;
        const qty = Number(line.units);
        const unitRupees = Number(priceValue);
        const discount = Number(line.discountText || 0);
        const rate = item && line.gstOn ? item.gstRate : 0;
        const skuGrossPaise = item && Number.isInteger(qty) && qty > 0 ? toPaise(unitRupees) * qty : 0;
        const generalGross = !item && Number(priceValue) > 0 ? Number(priceValue) : 0;
        const grossPaise = item ? skuGrossPaise : toPaise(generalGross);
        let discountPaise = 0;
        let discountTooHigh = false;
        try {
          discountPaise = lineDiscountPaise(grossPaise, Number.isFinite(discount) ? discount : 0, line.discountMode);
        } catch {
          discountTooHigh = grossPaise > 0;
        }
        const calc =
          item && Number.isFinite(unitRupees) && unitRupees >= 0 && Number.isInteger(qty) && qty > 0 && !discountTooHigh
            ? linePricing(toPaise(unitRupees), rate, qty, discountPaise)
            : null;
        const general = Math.max(0, fromPaise(Math.max(0, toPaise(generalGross) - discountPaise)));
        return {
          line,
          item,
          priceValue,
          qty,
          calc,
          general,
          generalGross,
          discountRupees: fromPaise(discountPaise),
          over: Boolean(item && qty > item.remaining),
          discountTooHigh,
        };
      }),
    [lines, items],
  );
  const overall = priced.reduce((sum, row) => sum + (row.calc ? row.calc.total : row.general), 0);
  const blocked = priced.some((row) => row.over || row.discountTooHigh);

  const patch = (key: string, next: Partial<Draft>) =>
    setLines((rows) => rows.map((row) => (row.key === key ? { ...row, ...next } : row)));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,440px)_1fr]">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Log a sale</CardTitle>
        </CardHeader>
        <CardContent>
          <form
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
                  await logClientSale(clientId, {
                    units: 0,
                    notes: String(formData.get("notes") ?? ""),
                    proofUrl: body.url,
                    lines: priced.map((row) =>
                      row.item
                        ? {
                            itemId: row.item.id,
                            units: row.qty,
                            unitPrice: row.item.basePrice,
                            discount: row.discountRupees,
                            gstTreatment: row.line.gstOn ? "included" : "none",
                          }
                        : {
                            amount: row.generalGross,
                            discount: row.discountRupees,
                            units: Number.isInteger(row.qty) ? row.qty : 0,
                            gstTreatment: row.line.gstOn ? "included" : "none",
                          },
                    ),
                  });
                  setLines([blank()]);
                  router.refresh();
                  toast.success("Sale logged");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Could not log sale");
                }
              });
            }}
          >
            {priced.map((row, index) => (
              <div key={row.line.key} className="space-y-2 rounded-xl border p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">Line {index + 1}</p>
                  {lines.length > 1 ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setLines((rows) => rows.filter((entry) => entry.key !== row.line.key))}>
                      Remove
                    </Button>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <Label>Item</Label>
                  <select
                    value={row.line.itemId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const nextItem = items.find((entry) => entry.id === nextId);
                      patch(row.line.key, { itemId: nextId, priceText: nextItem ? String(nextItem.basePrice) : "" });
                    }}
                    className={nativeSelectClass}
                    style={nativeSelectStyle}
                  >
                    <option value="">No SKU / General sale</option>
                    {items.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.sku} · {entry.name}
                        {entry.hsn ? ` · HSN ${entry.hsn}` : ""} · {formatInr(entry.basePrice)} · {entry.remaining} in stock
                      </option>
                    ))}
                  </select>
                </div>
                {row.item ? (
                  <p className="text-xs text-muted-foreground">
                    Catalog base price {formatInr(row.item.basePrice)} excl. GST. Discounts apply to this sale only.
                    {role === "ACCOUNT_SPECIALIST" ? " This rate is locked for Account Specialists." : " A typed rate is ignored; the catalog price is used."}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>{row.item ? "Unit price (₹, excl. GST)" : "Sale amount (₹)"}</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={row.priceValue}
                      readOnly={Boolean(row.item)}
                      disabled={Boolean(row.item) && role === "ACCOUNT_SPECIALIST"}
                      onChange={(e) => {
                        if (row.item) return;
                        patch(row.line.key, { priceText: e.target.value });
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Units</Label>
                    <Input
                      type="number"
                      min={row.item ? 1 : 0}
                      max={row.item ? row.item.remaining : undefined}
                      step={1}
                      required={Boolean(row.item)}
                      placeholder={row.item ? "1" : "Optional"}
                      value={row.line.units}
                      onChange={(e) => patch(row.line.key, { units: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
                  <div className="space-y-1">
                    <Label>Discount</Label>
                    <DraftNumberInput
                      min={0}
                      step="0.01"
                      aria-label="Discount amount"
                      value={row.line.discountText}
                      onValueChange={(discountText) => patch(row.line.key, { discountText })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`discount-unit-${row.line.key}`}>Unit</Label>
                    <select
                      id={`discount-unit-${row.line.key}`}
                      value={row.line.discountMode}
                      onChange={(e) => patch(row.line.key, { discountMode: e.target.value === "percent" ? "percent" : "amount" })}
                      className={nativeSelectClass}
                      style={nativeSelectStyle}
                    >
                      <option value="amount">₹</option>
                      <option value="percent">%</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={row.line.gstOn}
                    onChange={(e) => patch(row.line.key, { gstOn: e.target.checked })}
                  />
                  Charge GST{row.item ? ` (${row.item.gstRate}%)` : ""}
                </label>
                {row.discountTooHigh ? <p className="text-xs text-destructive">Discount cannot exceed the line amount</p> : null}
                {row.calc ? (
                  <p className={row.over ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {row.over
                      ? `Only ${row.item?.remaining} in stock`
                      : `Taxable ${formatInr(row.calc.base)}${row.calc.discount > 0 ? ` after discount ${formatInr(row.calc.discount)}` : ""} + GST ${formatInr(row.calc.gst)} = ${formatInr(row.calc.total)}`}
                  </p>
                ) : null}
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((rows) => [...rows, blank()])}>
              Add more
            </Button>
            <p className="text-sm font-medium tabular-nums">Sale total {formatInr(overall)}</p>
            <div className="space-y-1">
              <Label htmlFor="sale-note">Note (optional)</Label>
              <Input id="sale-note" name="notes" placeholder="Installment, SKU batch, or other context" />
            </div>
            <div className="space-y-1">
              <Label>Payment proof</Label>
              <Input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
            </div>
            <Button type="submit" size="sm" disabled={pending || blocked || overall <= 0}>
              {pending ? "Saving…" : "Log sale"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">This client</CardTitle>
          <p className="text-sm text-muted-foreground">
            {sales.restricted ? "Current month (IST) · " : ""}
            {sales.periodLabel} {formatInr(sales.periodTotal)}
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {sales.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sales in this period.</p>
          ) : (
            sales.entries.map((sale) => (
              <div key={sale.id} className="rounded-xl border bg-background/70 px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{formatDate(sale.soldAt)}</p>
                  <p className="font-medium tabular-nums">{formatInr(sale.amount)}</p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {sale.saleCount} {sale.saleCount === 1 ? "sale" : "sales"}
                  {` · ${sale.lineCount} ${sale.lineCount === 1 ? "line" : "lines"}`}
                  {sale.units ? ` · ${sale.units} units` : ""}
                  {` · ${sale.actorName}`}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <button type="button" className="text-xs font-medium text-primary" onClick={() => setOpenSale(sale)}>
                    View Details
                  </button>
                  {sale.invoiceId ? (
                    <button type="button" className="text-xs font-medium text-primary" onClick={() => setOpenSale(sale)}>
                      View Invoice
                    </button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <SideDrawer
        open={Boolean(openSale)}
        onOpenChange={(open) => {
          if (!open) setOpenSale(null);
        }}
        title="Sale details"
        description={openSale ? formatDate(openSale.soldAt) : undefined}
      >
        {openSale ? (
          <div className="space-y-4 text-sm">
            {openSale.groups.map((group) => (
              <SaleGroupDetails key={group.id} clientId={clientId} group={group} invoiceCtx={invoiceCtx} />
            ))}
            <div className="rounded-xl bg-muted px-3 py-2 text-xs">
              <p>Taxable {formatInr(openSale.taxableAmount)}</p>
              <p>Discount {formatInr(openSale.discountAmount)}</p>
              <p>GST {formatInr(openSale.gstAmount)}</p>
              <p className="font-medium">Day total {formatInr(openSale.amount)}</p>
            </div>
          </div>
        ) : null}
      </SideDrawer>
    </div>
  );
}

function SaleGroupDetails({
  clientId,
  group,
  invoiceCtx,
}: {
  clientId: string;
  group: SaleGroup;
  invoiceCtx: InvoiceContext;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {group.actorName} · {ROLE_LABELS[group.actorRole]}
      </p>
      {group.lines.map((line) => (
        <div key={line.id} className="rounded-xl border p-3">
          <p className="font-medium">
            {line.sku ? `${line.sku} · ` : ""}
            {line.name}
            {line.hsn ? ` · HSN ${line.hsn}` : ""}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Quantity</dt>
            <dd className="text-right tabular-nums">{line.units || "—"}</dd>
            <dt className="text-muted-foreground">Base price</dt>
            <dd className="text-right tabular-nums">{formatInr(line.catalogUnitPrice)}</dd>
            <dt className="text-muted-foreground">Sale unit price</dt>
            <dd className="text-right tabular-nums">{formatInr(line.unitPrice)}</dd>
            <dt className="text-muted-foreground">Discount</dt>
            <dd className="text-right tabular-nums">{formatInr(line.discountAmount)}</dd>
            <dt className="text-muted-foreground">Taxable</dt>
            <dd className="text-right tabular-nums">{formatInr(line.taxableAmount)}</dd>
            <dt className="text-muted-foreground">GST {line.gstTreatment === "none" ? "(none)" : `${line.gstRate}%`}</dt>
            <dd className="text-right tabular-nums">{formatInr(line.gstAmount)}</dd>
            <dt className="font-medium">Line total</dt>
            <dd className="text-right font-medium tabular-nums">{formatInr(line.amount)}</dd>
          </dl>
        </div>
      ))}
      {group.notes ? <p className="text-xs">{group.notes}</p> : null}
      {group.proofUrl ? (
        <a href={group.proofUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary">
          View proof
        </a>
      ) : (
        <p className="text-xs text-muted-foreground">No proof on this historical sale.</p>
      )}
      {group.invoiceId ? (
        <div className="flex gap-3">
          <Link href={`/invoices/${group.invoiceId}`} className="text-xs font-medium text-primary">
            View Invoice {group.invoiceNumber}
          </Link>
          <Link href={`/invoices/${group.invoiceId}?print=1`} className="text-xs font-medium text-primary">
            Download PDF
          </Link>
        </div>
      ) : invoiceCtx.canIssue ? (
        <InvoiceDialog
          clientId={clientId}
          ctx={invoiceCtx}
          label="Generate GST invoice"
          variant="ghost"
          sale={{
            saleGroupId: group.saleGroupId,
            soldAt: group.soldAt,
            gstRate: group.lines.find((line) => line.gstRate > 0)?.gstRate ?? invoiceCtx.client.gstRate ?? 18,
            lines: group.lines.map((line) => ({
              description: line.name,
              sacCode: line.hsn || invoiceCtx.defaultSac,
              quantity: line.units || 1,
              rate: line.unitPrice || line.taxableAmount,
              discount: line.discountAmount,
            })),
          }}
        />
      ) : null}
    </div>
  );
}
