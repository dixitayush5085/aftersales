"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { adjustStock, setStockItemArchived, zeroOutStockItem } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StockItemDialog } from "@/components/stock-item-dialog";
import type { InventoryItemView } from "@/lib/queries/inventory";

/** Row actions. Nothing here deletes; archive and zero-out keep history. */
export function StockItemActions({
  item,
  bookedUnits = 0,
}: {
  item: InventoryItemView;
  bookedUnits?: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"adjust" | "zero" | null>(null);
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const ledger = item.pool === "admin";

  const run = (work: () => Promise<void>, done: string) =>
    start(async () => {
      try {
        await work();
        toast.success(done);
        setMode(null);
        setUnits("");
        setReason("");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not update stock");
      }
    });

  const submitAdjust = () => {
    const delta = Number(units);
    if (!Number.isFinite(delta) || delta === 0) {
      toast.error("Enter units to add or remove, such as 5 or -2");
      return;
    }
    if (!reason.trim()) {
      toast.error("Enter a reason for this adjustment");
      return;
    }
    const next = item.remaining + delta;
    if (ledger && bookedUnits > 0 && next < bookedUnits) {
      const ok = window.confirm(
        `${bookedUnits} units of "${item.name}" are booked to clients. This ledger change does not update booked stock. Continue?`,
      );
      if (!ok) return;
    }
    run(() => adjustStock(item.id, delta, reason.trim()), ledger ? "Stock ledger adjusted" : "Booked quantity adjusted");
  };

  const submitZero = () => {
    if (!reason.trim()) {
      toast.error("Enter a reason for zeroing this stock");
      return;
    }
    run(() => zeroOutStockItem(item.id, reason.trim()), "Stock zeroed out");
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <StockItemDialog clientId={item.clientId} item={item} defaultTrack={item.track} />
      {item.isActive ? (
        <>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setMode("adjust")}>
            Adjust
          </Button>
          {item.remaining > 0 ? (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setMode("zero")}>
              Zero out
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`Archive ${item.sku || item.name}? It stays on record but can't be sold.`)) return;
              run(() => setStockItemArchived(item.id, true), "Archived");
            }}
          >
            Archive
          </Button>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => run(() => setStockItemArchived(item.id, false), "Restored")}
        >
          Restore
        </Button>
      )}

      <Dialog
        open={mode != null}
        onOpenChange={(open) => {
          if (!open) {
            setMode(null);
            setUnits("");
            setReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {mode === "zero"
                ? `Zero out ${item.sku || item.name}`
                : ledger
                  ? "Adjust company stock ledger"
                  : "Adjust booked quantity"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {mode === "adjust" ? (
              <div className="space-y-1">
                <Label htmlFor={`adjust-units-${item.id}`}>Units to add or remove</Label>
                <Input
                  id={`adjust-units-${item.id}`}
                  type="number"
                  step={1}
                  placeholder="+5 or -2"
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Current on hand: {item.remaining} units. Use a negative number to remove units.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                This sets {item.remaining} {ledger ? "ledger" : "booked"} units to 0.
                {ledger ? " Booked client stock stays unchanged." : ""}
              </p>
            )}
            <div className="space-y-1">
              <Label htmlFor={`adjust-reason-${item.id}`}>Reason</Label>
              <Input
                id={`adjust-reason-${item.id}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Damaged units, recount, or correction"
              />
            </div>
            <Button
              type="button"
              className="w-full"
              disabled={pending}
              onClick={mode === "zero" ? submitZero : submitAdjust}
            >
              {pending ? "Saving…" : mode === "zero" ? "Zero out stock" : "Save adjustment"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
