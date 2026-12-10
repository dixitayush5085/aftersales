import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StockItemActions } from "@/components/stock-item-actions";
import { StockItemDialog } from "@/components/stock-item-dialog";
import { TrackBadge } from "@/components/track-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatInr } from "@/lib/format";
import { AdminStockControls } from "@/components/admin-stock-controls";
import type { InventoryItemView, listClientInventory } from "@/lib/queries/inventory";
import type { Track } from "@/types";

type Data = Awaited<ReturnType<typeof listClientInventory>>;

export function ClientInventory({
  clientId,
  data,
  isAdmin,
  defaultTrack,
  companySales,
  canSellCompanyStock,
  companyItems,
}: {
  clientId: string;
  data: Data;
  isAdmin: boolean;
  defaultTrack: Track;
  companySales: { units: number; amount: number; count: number };
  canSellCompanyStock: boolean;
  companyItems: InventoryItemView[];
}) {
  const { items, valuation } = data;
  const live = items.filter((item) => item.isActive);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Client stock SKUs" value={String(live.length)} hint="This client's own inventory" />
        <Stat label="Client stock on hand" value={String(valuation.units)} hint="Units the client holds" />
        <Stat label="Stock value (excl. GST)" value={formatInr(valuation.base)} />
        <Stat label="Stock value (incl. GST)" value={formatInr(valuation.total)} hint={`GST ${formatInr(valuation.gst)}`} />
        <Stat
          label="Sold from company stock"
          value={String(companySales.units)}
          hint={`${companySales.count} sales · ${formatInr(companySales.amount)}. Not part of client stock.`}
        />
      </div>

      {canSellCompanyStock ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3">
          <div>
            <p className="text-sm font-medium">Record a sale from company stock</p>
            <p className="text-xs text-muted-foreground">Deducts company stock and logs the sale on this client.</p>
          </div>
          <AdminStockControls items={companyItems} clients={[]} presetClientId={clientId} hideAdd />
        </div>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">Client stock</CardTitle>
          {isAdmin ? <StockItemDialog clientId={clientId} defaultTrack={defaultTrack} /> : null}
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No stock recorded yet.
              {isAdmin ? " Use Add stock to create the first SKU." : " Admin adds stock; you can log sales against it."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>HSN</TableHead>
                    <TableHead className="text-right">Base</TableHead>
                    <TableHead className="text-right">GST</TableHead>
                    <TableHead className="text-right">Total / unit</TableHead>
                    <TableHead className="text-right">In stock</TableHead>
                    <TableHead>Received</TableHead>
                    {isAdmin ? <TableHead /> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id} className={item.isActive ? "" : "opacity-60"}>
                      <TableCell>
                        <p className="font-medium">{item.name}</p>
                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          {item.sku || "No SKU"} <TrackBadge track={item.track} className="px-2 py-0 text-[10px]" />
                          {!item.isActive ? <Badge variant="muted">Archived</Badge> : null}
                        </p>
                      </TableCell>
                      <TableCell>{item.hsn || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatInr(item.basePrice)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.gstRate}% · {formatInr(item.unitGst)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatInr(item.unitTotal)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.remaining <= 0 ? <Badge variant="destructive">Out</Badge> : item.remaining}
                        <p className="text-xs text-muted-foreground">of {item.quantity}</p>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(item.receivedAt)}
                        <p>{item.idleDays}d since last movement</p>
                      </TableCell>
                      {isAdmin ? (
                        <TableCell>
                          <StockItemActions item={item} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        This table is the client&apos;s own stock. Sales from company stock appear on the Sales tab and in &quot;Sold from company stock&quot; above, and do not land here unless you choose to add them.
      </p>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{value}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}
