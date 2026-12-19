import Link from "next/link";
import { redirect } from "next/navigation";
import { Boxes } from "lucide-react";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import { bookedUnitsByName, getAdminStock, getInventoryOverview } from "@/lib/queries/inventory";
import { AdminStockControls } from "@/components/admin-stock-controls";
import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/pagination";
import { StockItemActions } from "@/components/stock-item-actions";
import { TrackBadge } from "@/components/track-badge";
import { TrackFilter } from "@/components/track-filter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatInr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AGING_OPTIONS } from "@/types";

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "out", label: "Out of stock" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
] as const;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string; aging?: string; status?: string; q?: string; page?: string }>;
}) {
  await connection();
  const session = await auth();
  if (!session?.user) return null;
  if (session.user.role !== "ADMIN" && session.user.role !== "MANAGER") redirect("/");

  const params = await searchParams;
  const isAdmin = session.user.role === "ADMIN";
  const [data, admin, booked] = await Promise.all([
    isAdmin
      ? getInventoryOverview({
          track: params.track,
          aging: params.aging,
          status: params.status,
          q: params.q,
          page: Number(params.page || 1),
        })
      : Promise.resolve(null),
    getAdminStock(session.user),
    bookedUnitsByName(),
  ]);
  const summary = data?.summary;
  const filters = data?.filters ?? {
    track: null,
    status: "active",
    aging: null,
    q: "",
  };

  const href = (next: Partial<Record<"track" | "aging" | "status" | "q" | "page", string | null>>) => {
    const merged: Record<string, string | null | undefined> = {
      track: filters.track,
      aging: filters.aging,
      status: filters.status === "active" ? null : filters.status,
      q: filters.q || null,
      ...next,
    };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) if (value) query.set(key, value);
    const qs = query.toString();
    return qs ? `/inventory?${qs}` : "/inventory";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
          <p className="text-sm text-muted-foreground">
            Company stock is the sellable ledger. Client booked stock is reserved for each client and is adjusted separately.
          </p>
        </div>
        <AdminStockControls />
        {isAdmin ? (
          <TrackFilter
            basePath="/inventory"
            active={filters.track}
            locked={false}
            params={{
              status: filters.status === "active" ? undefined : filters.status,
              aging: filters.aging ?? undefined,
              q: filters.q || undefined,
            }}
          />
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Admin stock on hand"
          value={String(admin.valuation.units)}
          hint={
            isAdmin
              ? `${admin.items.filter((item) => item.isActive).length} company SKUs · ${formatInr(admin.valuation.base)} excl. GST`
              : `${admin.items.filter((item) => item.isActive).length} company SKUs`
          }
        />
        <Stat
          label="Units sold to clients"
          value={String(admin.sold.units)}
          hint={
            isAdmin
              ? `${admin.sold.count} company-stock sales · ${formatInr(admin.sold.amount)}`
              : `${admin.sold.count} company-stock sales`
          }
        />
        {isAdmin && summary ? (
          <>
            <Stat
              label="Client booked stock (all clients)"
              value={String(summary.units)}
              hint={`${summary.skus} booked SKUs · ${summary.outOfStock} out of stock`}
            />
            <Stat label="Client booked stock value (excl. GST)" value={formatInr(summary.base)} hint={`Incl. GST ${formatInr(summary.total)}`} />
            <Card>
              <CardContent className="space-y-1 p-4">
                <p className="text-xs text-muted-foreground">Idle client booked stock (excl. GST)</p>
                {(
                  [
                    ["30", summary.aging.d30],
                    ["60", summary.aging.d60],
                    ["90", summary.aging.d90],
                    ["180", summary.aging.d180],
                    ["365", summary.aging.d365],
                  ] as const
                ).map(([days, row]) => (
                  <Link
                    key={days}
                    href={href({ aging: days, status: null, page: null })}
                    className="flex items-center justify-between text-sm hover:text-primary"
                  >
                    <span>{days}+ days</span>
                    <span className="tabular-nums">
                      {row.skus} SKUs · {formatInr(row.base)}
                    </span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Company stock</h2>
          <p className="text-sm text-muted-foreground">Ledger on hand for Admin / Manager. Sales deduct this pool. Booked client quantities are warnings only.</p>
        </div>
        {admin.items.length === 0 ? (
          <EmptyState icon={Boxes} title="No company stock yet" description="Use Add stock to put the first SKU in the company pool." />
        ) : (
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead>HSN</TableHead>
                  <TableHead className="text-right">Base / GST</TableHead>
                  <TableHead className="text-right">On hand</TableHead>
                  {isAdmin ? <TableHead className="text-right">Value (excl. GST)</TableHead> : null}
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {admin.items.map((item) => (
                  <TableRow key={item.id} className={item.isActive ? "" : "opacity-60"}>
                    <TableCell>
                      <p className="font-medium">{item.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.sku || "No SKU"}
                        {!item.isActive ? " · Archived" : ""}
                      </p>
                    </TableCell>
                    <TableCell>{item.hsn || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatInr(item.basePrice)}
                      <p className="text-xs text-muted-foreground">{item.gstRate}% GST</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.remaining <= 0 ? <Badge variant="destructive">Out</Badge> : item.remaining}
                      <p className="text-xs text-muted-foreground">of {item.quantity}</p>
                    </TableCell>
                    {isAdmin ? <TableCell className="text-right tabular-nums">{formatInr(item.valueBase)}</TableCell> : null}
                    <TableCell>
                      {booked[item.name.toLowerCase()] ? (
                        <p className="mb-1 text-xs text-warning">{booked[item.name.toLowerCase()]} booked to clients</p>
                      ) : null}
                      <StockItemActions item={item} bookedUnits={booked[item.name.toLowerCase()] ?? 0} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div>
          <h3 className="text-sm font-medium">Sales to clients</h3>
          <p className="text-xs text-muted-foreground">Outflow from company stock. These rows do not add client inventory.</p>
        </div>
        {admin.sales.length === 0 ? (
          <p className="text-sm text-muted-foreground">No company-stock sales yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {admin.sales.map((sale) => (
                  <TableRow key={sale.id}>
                    <TableCell>
                      <Link href={`/clients/${sale.clientId}/sales`} className="hover:text-primary">
                        {sale.clientName}
                      </Link>
                    </TableCell>
                    <TableCell>{sale.sku || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{sale.units}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatInr(sale.amount)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDate(sale.soldAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {isAdmin && data ? (
        <>
      <div>
        <h2 className="text-lg font-semibold">Client booked stock across all clients</h2>
        <p className="text-sm text-muted-foreground">Reserved quantities for each client. Add or edit them from that client&apos;s Inventory tab. These rows are not the company ledger.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex gap-1 rounded-xl border bg-card p-1 text-sm">
          {STATUSES.map((item) => (
            <Link
              key={item.value}
              href={href({ status: item.value === "active" ? null : item.value, aging: null, page: null })}
              className={cn(
                "rounded-lg px-3 py-1.5 font-medium",
                !filters.aging && filters.status === item.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent",
              )}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="inline-flex gap-1 rounded-xl border bg-card p-1 text-sm">
          {AGING_OPTIONS.map((item) => (
            <Link
              key={item.value}
              href={href({ aging: filters.aging === item.value ? null : item.value, status: null, page: null })}
              className={cn(
                "rounded-lg px-3 py-1.5 font-medium",
                filters.aging === item.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
              )}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <form action="/inventory" className="flex items-end gap-2">
          {filters.track ? <input type="hidden" name="track" value={filters.track} /> : null}
          {filters.status !== "active" ? <input type="hidden" name="status" value={filters.status} /> : null}
          {filters.aging ? <input type="hidden" name="aging" value={filters.aging} /> : null}
          <div className="space-y-1">
            <Label htmlFor="inventory-search">Search stock</Label>
            <Input id="inventory-search" name="q" defaultValue={filters.q} placeholder="SKU, name, HSN or client" className="w-64" />
          </div>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      </div>

      {data.items.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title="No matching stock"
          description="Try a different filter, or add stock from a client's Inventory tab."
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>HSN</TableHead>
                  <TableHead className="text-right">Base / GST</TableHead>
                  <TableHead className="text-right">In stock</TableHead>
                  <TableHead className="text-right">Value (excl. / incl. GST)</TableHead>
                  <TableHead>Last movement</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id} className={item.isActive ? "" : "opacity-60"}>
                    <TableCell>
                      <p className="font-medium">{item.name}</p>
                      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {item.sku || "No SKU"} <TrackBadge track={item.track} className="px-2 py-0 text-[10px]" />
                        {!item.isActive ? <Badge variant="muted">Archived</Badge> : null}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Link href={`/clients/${item.clientId}/inventory`} className="hover:text-primary">
                        {item.clientName}
                      </Link>
                    </TableCell>
                    <TableCell>{item.hsn || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatInr(item.basePrice)}
                      <p className="text-xs text-muted-foreground">{item.gstRate}% GST</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.remaining <= 0 ? <Badge variant="destructive">Out</Badge> : item.remaining}
                      <p className="text-xs text-muted-foreground">of {item.quantity}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatInr(item.valueBase)}
                      <p className="text-xs text-muted-foreground">{formatInr(item.valueTotal)}</p>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDate(item.lastMovementAt)}
                      <p className={item.idleDays >= 90 && item.remaining > 0 ? "text-destructive" : ""}>
                        {item.idleDays} days idle
                      </p>
                    </TableCell>
                    <TableCell>
                      {isAdmin ? <StockItemActions item={item} /> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination page={data.page} pageCount={data.pageCount} hrefFor={(p) => href({ page: String(p) })} />
        </>
      )}
        </>
      ) : null}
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
