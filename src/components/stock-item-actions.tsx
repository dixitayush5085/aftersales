"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { adjustStock, setStockItemArchived, zeroOutStockItem } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { StockItemDialog } from "@/components/stock-item-dialog";
import type { InventoryItemView } from "@/lib/queries/inventory";

/** Admin-only row actions. Nothing here deletes; archive and zero-out keep history. */
export function StockItemActions({ item }: { item: InventoryItemView }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const run = (work: () => Promise<void>, done: string) =>
    start(async () => {
      try {
        await work();
        toast.success(done);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not update stock");
      }
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <StockItemDialog clientId={item.clientId} item={item} defaultTrack={item.track} />
      {item.isActive ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              const raw = window.prompt("Add (+5) or remove (-2) units:");
              if (!raw) return;
              const reason = window.prompt("Reason for this adjustment:");
              if (!reason) return;
              run(() => adjustStock(item.id, Number(raw), reason), "Stock adjusted");
            }}
          >
            Adjust
          </Button>
          {item.remaining > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => {
                const reason = window.prompt(`Zero out ${item.remaining} units. Reason:`);
                if (!reason) return;
                run(() => zeroOutStockItem(item.id, reason), "Stock zeroed out");
              }}
            >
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
    </div>
  );
}
