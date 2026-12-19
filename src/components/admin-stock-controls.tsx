"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createAdminStock } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInr } from "@/lib/format";
import { nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
import { linePricing } from "@/lib/inventory-math";
import { istDateKey } from "@/lib/ist-date";
import { toPaise } from "@/lib/payments-math";
import { GST_RATE_OPTIONS, TRACKS, TRACK_LABELS } from "@/types";


export function AdminStockControls() {
  return <AddAdminStockDialog />;
}

function AddAdminStockDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [price, setPrice] = useState("");
  const [rate, setRate] = useState("18");
  const [qty, setQty] = useState("");

  const lineQty = Number(qty);
  const line = lineQty > 0 ? linePricing(toPaise(Number(price) || 0), Number(rate) || 0, lineQty) : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <Plus className="h-4 w-4" />
          Add stock
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add company stock</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          action={(formData) => {
            start(async () => {
              try {
                const res = await createAdminStock({
                  name: String(formData.get("name") ?? ""),
                  hsn: String(formData.get("hsn") ?? ""),
                  gstRate: Number(rate),
                  basePrice: Number(price),
                  notes: String(formData.get("notes") ?? ""),
                  track: String(formData.get("track") ?? "") || undefined,
                  quantity: Number(qty),
                  receivedOn: String(formData.get("receivedOn") ?? ""),
                  lotNotes: String(formData.get("notes") ?? ""),
                  purchaseCost: formData.get("purchaseCost") ? Number(formData.get("purchaseCost")) : undefined,
                });
                toast.success(`Added ${res.sku} to company stock`);
                setOpen(false);
                setPrice("");
                setQty("");
                router.refresh();
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not add stock");
              }
            });
          }}
        >
          <p className="text-xs text-muted-foreground">
            This goes into company stock. It is not added to any client&apos;s inventory.
          </p>
          <div className="space-y-1">
            <Label>SKU name (unique, case-insensitive)</Label>
            <Input name="name" required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>HSN code</Label>
              <Input name="hsn" inputMode="numeric" placeholder="6109" />
            </div>
            <div className="space-y-1">
              <Label>GST rate %</Label>
              <select value={rate} onChange={(e) => setRate(e.target.value)} className={nativeSelectClass} style={nativeSelectStyle}>
                {GST_RATE_OPTIONS.map((r) => (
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
              <Input type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label>Quantity (units)</Label>
              <Input type="number" min={1} step={1} placeholder="1" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
          </div>
          {line ? (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Stock value {formatInr(line.base)} + GST {formatInr(line.gst)} = {formatInr(line.total)}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>Received on (IST)</Label>
              <Input name="receivedOn" type="date" defaultValue={istDateKey()} max={istDateKey()} required />
            </div>
            <div className="space-y-1">
              <Label>Track</Label>
              <select name="track" defaultValue="all_platforms" className={nativeSelectClass} style={nativeSelectStyle}>
                {TRACKS.map((t) => (
                  <option key={t} value={t}>
                    {TRACK_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label>Purchase cost / unit (₹, admin only)</Label>
            <Input name="purchaseCost" type="number" min={0} step="0.01" placeholder="0.00" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-stock-notes">Notes (optional)</Label>
            <Input id="admin-stock-notes" name="notes" placeholder="Supplier invoice or lot note" />
          </div>
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Saving…" : "Add to company stock"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
