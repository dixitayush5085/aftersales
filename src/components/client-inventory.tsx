import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StockItemActions } from "@/components/stock-item-actions";
import { StockItemDialog } from "@/components/stock-item-dialog";
import { TrackBadge } from "@/components/track-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatInr } from "@/lib/format";
import type { listClientInventory } from "@/lib/queries/inventory";
import type { Track } from "@/types";

type Data = Awaited<ReturnType<typeof listClientInventory>>;

export function ClientInventory({
  clientId,
  data,
  isAdmin,
  showValuation,
  defaultTrack,
  companySales,
}: {
  clientId: string;
  data: Data;
  isAdmin: boolean;
  showValuation: boolean;
  defaultTrack: Track;
  companySales: { units: number; amount: number; count: number };
}) {
  const { items, valuation } = data;
  const live = items.filter((item) => item.isActive);

  return (
    <div className="space-y-4">
      <div className={`grid gap-4 sm:grid-cols-2 ${showValuation ? "lg:grid-cols-5" : "lg:grid-cols-3"}`}>
        <Stat label="Client booked stock SKUs" value={String(live.length)} hint="Reserved / booked for this client" />
        <Stat label="Client booked stock on hand" value={String(valuation.units)} hint="Booked units, not the company ledger" />
        {showValuation ? (
          <>
            <Stat label="Booked stock value (excl. GST)" value={formatInr(valuation.base)} />
            <Stat label="Booked stock value (incl. GST)" value={formatInr(valuation.total)} hint={`GST ${formatInr(valuation.gst)}`} />
          </>
        ) : null}
        <Stat
          label="Sold from company stock"
          value={String(companySales.units)}
          hint={`${companySales.count} sales · ${formatInr(companySales.amount)}. Deducted from the company ledger.`}
        />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">Client booked stock</CardTitle>
          {isAdmin ? <StockItemDialog clientId={clientId} defaultTrack={defaultTrack} /> : null}
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No booked stock recorded yet.
              {isAdmin ? " Use Add stock to create the first SKU." : " Admin adds booked stock. Company sales are logged on the Sales tab."}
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
        Booked stock is reserved for this client. Sales on the Sales tab deduct company stock ledger units, not this booked list.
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
