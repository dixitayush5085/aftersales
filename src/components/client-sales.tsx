"use client";

import { useState, useTransition } from "react";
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

type Sales = Awaited<ReturnType<typeof listClientSales>>;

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
  const [saleKey, setSaleKey] = useState(0);
  const [itemId, setItemId] = useState("");
  const [units, setUnits] = useState("");
  // null = follow the SKU price; a string = the seller overrode it (discount etc.).
  const [amountOverride, setAmountOverride] = useState<string | null>(null);

  const item = items.find((entry) => entry.id === itemId) ?? null;
  const qty = Number(units);
  const line = item && Number.isInteger(qty) && qty > 0 ? linePricing(item.basePricePaise, item.gstRate, qty) : null;
  const overStock = Boolean(item && line && qty > item.remaining);
  const amountValue = amountOverride ?? (line ? String(line.total) : "");

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_1fr]">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Log a sale</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            key={saleKey}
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
                    amount: Number(amountValue || 0) || undefined,
                    units: Number(units || 0),
                    itemId: itemId || undefined,
                    sku: String(formData.get("sku") ?? ""),
                    notes: String(formData.get("notes") ?? ""),
                    proofUrl,
                  });
                  setSaleKey((key) => key + 1);
                  setItemId("");
                  setUnits("");
                  setAmountOverride(null);
                  router.refresh();
                  toast.success("Sale logged");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Could not log sale");
                }
              });
            }}
          >
            {items.length > 0 ? (
              <div className="space-y-1">
                <Label>SKU from stock</Label>
                <select
                  value={itemId}
                  onChange={(e) => {
                    setItemId(e.target.value);
                    setAmountOverride(null);
                  }}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  <option value="">No SKU (manual entry)</option>
                  {items.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.sku} · {entry.name} · {entry.remaining} in stock
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                min={0}
                step="0.01"
                placeholder="Sale ₹"
                required
                value={amountValue}
                onChange={(e) => setAmountOverride(e.target.value)}
              />
              <Input
                type="number"
                min={item ? 1 : 0}
                max={item ? item.remaining : undefined}
                step={1}
                placeholder="Units"
                required={Boolean(item)}
                value={units}
                onChange={(e) => {
                  setUnits(e.target.value);
                  setAmountOverride(null);
                }}
              />
            </div>
            {item && line ? (
              <p className={overStock ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {overStock
                  ? `Only ${item.remaining} in stock`
                  : `${formatInr(line.base)} + GST ${item.gstRate}% ${formatInr(line.gst)} = ${formatInr(line.total)}. Edit the amount to apply a discount. ${item.remaining - qty} left after this sale.`}
              </p>
            ) : null}
            {!item ? <Input name="sku" placeholder="SKU or item reference (optional)" /> : null}
            <Input name="notes" placeholder="Optional note" />
            <div className="space-y-1">
              <Label>Payment proof</Label>
              <Input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" />
            </div>
            <Button type="submit" size="sm" disabled={pending || overStock}>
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
                    sale.source === "admin_stock" ? "Company stock" : "",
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
