"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
import { linePricing } from "@/lib/inventory-math";
import { toPaise } from "@/lib/payments-math";

type Sales = Awaited<ReturnType<typeof listClientSales>>;

type Draft = {
  key: string;
  itemId: string;
  units: string;
  priceText: string;
  gstOn: boolean;
};

const blank = (): Draft => ({ key: crypto.randomUUID(), itemId: "", units: "", priceText: "", gstOn: true });
const selectClass = "flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm";

export function ClientSales({
  clientId,
  sales,
  items = [],
}: {
  clientId: string;
  sales: Sales;
  items?: SellableItem[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [lines, setLines] = useState<Draft[]>([blank()]);

  const priced = useMemo(
    () =>
      lines.map((line) => {
        const item = items.find((entry) => entry.id === line.itemId) ?? null;
        const priceValue = line.priceText !== "" ? line.priceText : item ? String(item.basePrice) : "";
        const qty = Number(line.units);
        const unitRupees = Number(priceValue);
        const rate = item && line.gstOn ? item.gstRate : 0;
        const calc =
          item && Number.isFinite(unitRupees) && unitRupees >= 0 && Number.isInteger(qty) && qty > 0
            ? linePricing(toPaise(unitRupees), rate, qty)
            : null;
        const general = !item && Number(priceValue) > 0 ? Number(priceValue) : 0;
        return { line, item, priceValue, qty, calc, general, over: Boolean(item && qty > item.remaining) };
      }),
    [lines, items],
  );
  const overall = priced.reduce((sum, row) => sum + (row.calc ? row.calc.total : row.general), 0);
  const blocked = priced.some((row) => row.over);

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
                  let proofUrl = "";
                  if (file instanceof File && file.size) {
                    const upload = new FormData();
                    upload.set("clientId", clientId);
                    upload.set("file", file);
                    const res = await fetch("/api/uploads", { method: "POST", body: upload });
                    const body = (await res.json()) as { url?: string; error?: string };
                    if (!res.ok || !body.url) {
                      toast.error(body.error || "Upload failed");
                      return;
                    }
                    proofUrl = body.url;
                  }
                  await logClientSale(clientId, {
                    units: 0,
                    notes: String(formData.get("notes") ?? ""),
                    proofUrl,
                    lines: priced.map((row) =>
                      row.item
                        ? {
                            itemId: row.item.id,
                            units: row.qty,
                            unitPrice: Number(row.priceValue),
                            gstTreatment: row.line.gstOn ? "included" : "none",
                          }
                        : {
                            amount: row.general,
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
                    onChange={(e) => patch(row.line.key, { itemId: e.target.value, priceText: "" })}
                    className={selectClass}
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
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>{row.item ? "Unit price (₹, excl. GST)" : "Sale amount (₹)"}</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={row.priceValue}
                      onChange={(e) => patch(row.line.key, { priceText: e.target.value })}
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
                      value={row.line.units}
                      onChange={(e) => patch(row.line.key, { units: e.target.value })}
                    />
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
                {row.calc ? (
                  <p className={row.over ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {row.over
                      ? `Only ${row.item?.remaining} in stock`
                      : `Taxable ${formatInr(row.calc.base)} + GST ${formatInr(row.calc.gst)} = ${formatInr(row.calc.total)}`}
                  </p>
                ) : null}
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((rows) => [...rows, blank()])}>
              Add more
            </Button>
            <p className="text-sm font-medium tabular-nums">Sale total {formatInr(overall)}</p>
            <Input name="notes" placeholder="Optional note" />
            <div className="space-y-1">
              <Label>Payment proof</Label>
              <Input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" />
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
                  <p className="font-medium tabular-nums">{formatInr(sale.amount)}</p>
                  <p className="text-xs text-muted-foreground">{formatDate(sale.soldAt)}</p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[
                    sale.units ? `${sale.units} units` : "",
                    sale.sku ? `SKU ${sale.sku}` : "",
                    `${sale.actorName} · ${ROLE_LABELS[sale.actorRole]}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {sale.notes ? <p className="text-xs">{sale.notes}</p> : null}
                {sale.proofUrl ? (
                  <a href={sale.proofUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary">
                    View proof
                  </a>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
