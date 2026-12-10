"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createAdminStock, recordAdminSaleToClient } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInr } from "@/lib/format";
import { linePricing } from "@/lib/inventory-math";
import { istDateKey } from "@/lib/ist-date";
import { toPaise } from "@/lib/payments-math";
import { GST_RATE_OPTIONS, TRACKS, TRACK_LABELS } from "@/types";
import type { InventoryItemView } from "@/lib/queries/inventory";

const selectClass = "flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm";

export function AdminStockControls({
  items,
  clients,
  presetClientId,
  hideAdd,
}: {
  items: InventoryItemView[];
  clients: { id: string; name: string }[];
  /** When set, the sale is recorded against this client and the picker is hidden. */
  presetClientId?: string;
  hideAdd?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {hideAdd ? null : <AddAdminStockDialog />}
      <RecordSaleDialog items={items} clients={clients} presetClientId={presetClientId} />
    </div>
  );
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
            <Label>SKU name</Label>
            <Input name="name" required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>HSN code</Label>
              <Input name="hsn" inputMode="numeric" placeholder="e.g. 6109" />
            </div>
            <div className="space-y-1">
              <Label>GST rate %</Label>
              <select value={rate} onChange={(e) => setRate(e.target.value)} className={selectClass}>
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
              <Label>Quantity</Label>
              <Input type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} required />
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
              <select name="track" defaultValue="all_platforms" className={selectClass}>
                {TRACKS.map((t) => (
                  <option key={t} value={t}>
                    {TRACK_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Input name="notes" placeholder="Notes (optional)" />
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Saving…" : "Add to company stock"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RecordSaleDialog({
  items,
  clients,
  presetClientId,
}: {
  items: InventoryItemView[];
  clients: { id: string; name: string }[];
  presetClientId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [itemId, setItemId] = useState("");
  const [clientId, setClientId] = useState(presetClientId ?? "");
  const [units, setUnits] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [addToClient, setAddToClient] = useState(false);

  const sellable = items.filter((item) => item.isActive && item.remaining > 0);
  const item = sellable.find((entry) => entry.id === itemId) ?? null;
  const qty = Number(units);
  const price = unitPrice === "" ? item?.basePrice ?? 0 : Number(unitPrice);
  const line = item && Number.isInteger(qty) && qty > 0 ? linePricing(toPaise(price || 0), item.gstRate, qty) : null;
  const overStock = Boolean(item && qty > item.remaining);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setItemId("");
          setUnits("");
          setUnitPrice("");
          setAddToClient(false);
          if (!presetClientId) setClientId("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          Record sale to client
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sell company stock</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          action={(formData) => {
            start(async () => {
              try {
                if (!item) {
                  toast.error("Choose a SKU");
                  return;
                }
                const target = presetClientId || clientId;
                if (!target) {
                  toast.error("Choose a client");
                  return;
                }
                await recordAdminSaleToClient({
                  itemId: item.id,
                  clientId: target,
                  units: qty,
                  unitPrice: unitPrice === "" ? undefined : Number(unitPrice),
                  notes: String(formData.get("notes") ?? ""),
                  addToClientStock: addToClient,
                });
                toast.success(addToClient ? "Sale recorded and added to client stock" : "Sale recorded");
                setOpen(false);
                router.refresh();
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not record sale");
              }
            });
          }}
        >
          <p className="text-xs text-muted-foreground">
            Units come out of company stock and show on the client&apos;s sales history. They are not added to the
            client&apos;s own stock unless you check the box below.
          </p>
          <div className="space-y-1">
            <Label>Company SKU</Label>
            <select
              value={itemId}
              onChange={(e) => {
                setItemId(e.target.value);
                setUnitPrice("");
              }}
              className={selectClass}
              required
            >
              <option value="">Select stock</option>
              {sellable.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.sku} · {entry.name} · {entry.remaining} on hand
                </option>
              ))}
            </select>
          </div>
          {presetClientId ? null : (
            <div className="space-y-1">
              <Label>Client</Label>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={selectClass} required>
                <option value="">Select client</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>Quantity</Label>
              <Input type="number" min={1} step={1} value={units} onChange={(e) => setUnits(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label>Sale price / unit (excl. GST)</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                placeholder={item ? String(item.basePrice) : "Base price"}
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
              />
            </div>
          </div>
          {line ? (
            <p className={overStock ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {overStock
                ? `Only ${item?.remaining} in company stock`
                : `${formatInr(line.base)} + GST ${item?.gstRate}% ${formatInr(line.gst)} = ${formatInr(line.total)}`}
            </p>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={addToClient}
              onChange={(e) => setAddToClient(e.target.checked)}
            />
            <span>Also add these units to the client&apos;s own inventory</span>
          </label>
          <Input name="notes" placeholder="Notes (optional)" />
          <Button type="submit" className="w-full" disabled={pending || overStock || sellable.length === 0}>
            {pending ? "Saving…" : "Record sale"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
