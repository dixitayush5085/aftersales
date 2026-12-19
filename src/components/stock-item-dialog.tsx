"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createStockItem, updateStockItem } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInr } from "@/lib/format";
import { nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
import { linePricing } from "@/lib/inventory-math";
import { istDateKey } from "@/lib/ist-date";
import { toPaise } from "@/lib/payments-math";
import { GST_RATE_OPTIONS, TRACKS, TRACK_LABELS, type Track } from "@/types";
import type { InventoryItemView } from "@/lib/queries/inventory";


/** Admin dialog: add a new SKU (stock-in) or edit an existing one. */
export function StockItemDialog({
  clientId,
  item,
  defaultTrack,
}: {
  clientId: string;
  item?: InventoryItemView;
  defaultTrack: Track;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [price, setPrice] = useState(item ? String(item.basePrice) : "");
  const [rate, setRate] = useState(item ? String(item.gstRate) : "18");
  const [qty, setQty] = useState("");

  const unit = linePricing(toPaise(Number(price) || 0), Number(rate) || 0, 1);
  const lineQty = Number(qty);
  const line = !item && lineQty > 0 ? linePricing(toPaise(Number(price) || 0), Number(rate) || 0, lineQty) : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {item ? (
          <Button type="button" size="sm" variant="outline">
            Edit
          </Button>
        ) : (
          <Button type="button" size="sm">
            <Plus className="h-4 w-4" />
            Add stock
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? `Edit ${item.sku || item.name}` : "Add stock (new SKU)"}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          action={(formData) => {
            start(async () => {
              try {
                const common = {
                  name: String(formData.get("name") ?? ""),
                  hsn: String(formData.get("hsn") ?? ""),
                  gstRate: Number(rate),
                  basePrice: Number(price),
                  notes: String(formData.get("notes") ?? ""),
                  track: String(formData.get("track") ?? "") || undefined,
                };
                if (item) {
                  await updateStockItem(item.id, common);
                  toast.success("SKU updated");
                } else {
                  const res = await createStockItem(clientId, {
                    ...common,
                    quantity: Number(qty),
                    receivedOn: String(formData.get("receivedOn") ?? ""),
                  });
                  toast.success(`Added ${res.sku}`);
                }
                setOpen(false);
                router.refresh();
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not save");
              }
            });
          }}
        >
          <div className="space-y-1">
            <Label>SKU name (unique, case-insensitive)</Label>
            <Input name="name" defaultValue={item?.name} required />
          </div>
          {!item ? (
            <p className="text-xs text-muted-foreground">The SKU number (SKU-1001, 1002…) is assigned automatically.</p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>HSN code</Label>
              <Input name="hsn" defaultValue={item?.hsn} inputMode="numeric" placeholder="6109" />
            </div>
            <div className="space-y-1">
              <Label>GST rate %</Label>
              <select value={rate} onChange={(e) => setRate(e.target.value)} className={nativeSelectClass} style={nativeSelectStyle}>
                {[...new Set([...GST_RATE_OPTIONS, Number(rate)])]
                  .filter((r) => Number.isFinite(r))
                  .sort((a, b) => a - b)
                  .map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>Base price / unit (₹, excl. GST)</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </div>
            {!item ? (
              <div className="space-y-1">
                <Label>Quantity (units)</Label>
                <Input type="number" min={1} step={1} placeholder="1" value={qty} onChange={(e) => setQty(e.target.value)} required />
              </div>
            ) : null}
          </div>
          {Number(price) > 0 ? (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Per unit: {formatInr(unit.base)} + GST {formatInr(unit.gst)} = {formatInr(unit.total)}
              {line ? ` · Stock value ${formatInr(line.base)} + GST ${formatInr(line.gst)} = ${formatInr(line.total)}` : ""}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            {!item ? (
              <div className="space-y-1">
                <Label>Received on (IST)</Label>
                <Input name="receivedOn" type="date" defaultValue={istDateKey()} max={istDateKey()} required />
              </div>
            ) : null}
            <div className="space-y-1">
              <Label>Track</Label>
              <select name="track" defaultValue={item?.track ?? defaultTrack} className={nativeSelectClass} style={nativeSelectStyle}>
                {TRACKS.map((t) => (
                  <option key={t} value={t}>
                    {TRACK_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="stock-item-notes">Notes (optional)</Label>
            <Input id="stock-item-notes" name="notes" defaultValue={item?.notes} placeholder="Supplier invoice or lot note" />
          </div>
          {item ? (
            <p className="text-xs text-muted-foreground">Price and GST changes apply to future sales only.</p>
          ) : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Saving…" : item ? "Save changes" : "Add stock"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
