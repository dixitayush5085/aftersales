import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { istDaysAgo, istDaysBetween } from "@/lib/ist-date";
import { fromPaise, linePricing, stockValuation, unitPricing } from "@/lib/inventory-math";
import { Client } from "@/models/client";
import { InventoryItem, SaleLog } from "@/models/ops";
import { clientMatchFor, type SessionUser } from "@/lib/rbac";
import { idString } from "@/lib/utils";
import { isTrack } from "@/lib/tracks";
import type { Track } from "@/types";

type ItemRow = {
  _id: Types.ObjectId;
  clientId: Types.ObjectId;
  sku?: string | null;
  name: string;
  hsn?: string | null;
  gstRate?: number | null;
  basePricePaise?: number | null;
  quantity: number;
  remaining: number;
  track?: string | null;
  notes?: string | null;
  receivedAt?: Date | null;
  lastMovementAt?: Date | null;
  isActive?: boolean | null;
  archivedAt?: Date | null;
  pool?: string | null;
};

export type InventoryItemView = ReturnType<typeof toView>;

function toView(row: ItemRow, clientName = "") {
  const basePaise = Number(row.basePricePaise ?? 0);
  const gstRate = Number(row.gstRate ?? 0);
  const unit = unitPricing(basePaise, gstRate);
  const value = linePricing(basePaise, gstRate, row.remaining);
  const last = row.lastMovementAt ?? row.receivedAt ?? null;
  return {
    id: idString(row._id),
    clientId: idString(row.clientId),
    clientName,
    sku: row.sku || "",
    name: row.name,
    hsn: row.hsn || "",
    gstRate,
    basePrice: unit.base,
    unitGst: unit.gst,
    unitTotal: unit.total,
    quantity: row.quantity,
    remaining: row.remaining,
    sold: row.quantity - row.remaining,
    track: (isTrack(row.track) ? row.track : "all_platforms") as Track,
    notes: row.notes || "",
    receivedAt: row.receivedAt ? new Date(row.receivedAt).toISOString() : "",
    lastMovementAt: last ? new Date(last).toISOString() : "",
    /** Whole IST days since the last stock-in, sale or adjustment. */
    idleDays: last ? istDaysBetween(new Date(last)) : 0,
    isActive: row.isActive !== false,
    archivedAt: row.archivedAt ? new Date(row.archivedAt).toISOString() : null,
    pool: row.pool === "admin" ? "admin" : "client",
    valueBase: value.base,
    valueTotal: value.total,
  };
}

/** Units currently booked to clients, keyed by lowercased SKU name. */
export async function bookedUnitsByName() {
  await dbConnect();
  const rows = await InventoryItem.aggregate<{ _id: string; units: number }>([
    { $match: { pool: { $ne: "admin" }, isActive: { $ne: false } } },
    { $group: { _id: { $toLower: "$name" }, units: { $sum: "$remaining" } } },
  ]);
  return Object.fromEntries(rows.map((row) => [row._id, Number(row.units ?? 0)]));
}

/** Everything one client has in stock (the caller has already checked access). */
export async function listClientInventory(clientId: string, opts: { includeArchived?: boolean } = {}) {
  await dbConnect();
  const rows = await InventoryItem.find({
    clientId: new Types.ObjectId(clientId),
    pool: { $ne: "admin" },
    ...(opts.includeArchived ? {} : { isActive: { $ne: false } }),
  })
    .sort({ isActive: -1, skuNumber: -1, createdAt: -1 })
    .lean<ItemRow[]>();
  const items = rows.map((row) => toView(row));
  const live = items.filter((item) => item.isActive);
  return {
    items,
    valuation: stockValuation(
      live.map((i) => ({ remaining: i.remaining, basePricePaise: Math.round(i.basePrice * 100), gstRate: i.gstRate })),
    ),
  };
}

/** Active company-stock SKUs for the client sale form. Stock is shared across clients. */
export async function listSellableItems(clientId?: string) {
  void clientId;
  await dbConnect();
  const rows = await InventoryItem.find({
    pool: "admin",
    isActive: { $ne: false },
    remaining: { $gt: 0 },
  })
    .sort({ skuNumber: 1 })
    .lean<ItemRow[]>();
  return rows.map((row) => {
    const view = toView(row);
    return {
      id: view.id,
      sku: view.sku,
      name: view.name,
      hsn: view.hsn,
      gstRate: view.gstRate,
      basePrice: view.basePrice,
      basePricePaise: Math.round(view.basePrice * 100),
      remaining: view.remaining,
    };
  });
}
export type SellableItem = Awaited<ReturnType<typeof listSellableItems>>[number];

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PAGE_SIZE = 25;

export type InventoryFilters = {
  track?: string | null;
  /** "30" | "60" | "90": at least this many whole IST days without movement. */
  aging?: string | null;
  /** "active" (default) | "archived" | "out" (active, zero on hand) | "all". */
  status?: string | null;
  q?: string | null;
  page?: number;
};

/** Admin stock overview across every client. */
export async function getInventoryOverview(filters: InventoryFilters) {
  await dbConnect();
  const page = Math.max(1, filters.page ?? 1);
  const track = isTrack(filters.track) ? filters.track : null;
  const status = ["active", "archived", "out", "all"].includes(String(filters.status)) ? String(filters.status) : "active";
  const agingDays = ["30", "60", "90", "180", "365"].includes(String(filters.aging)) ? Number(filters.aging) : null;

  const base: Record<string, unknown> = { pool: { $ne: "admin" } };
  if (track) base.track = track;

  // Summary: live (active) stock only, within the track filter.
  const live = await InventoryItem.find({ ...base, isActive: { $ne: false } })
    .select("remaining basePricePaise gstRate lastMovementAt receivedAt")
    .lean<ItemRow[]>();
  const valuation = stockValuation(
    live.map((i) => ({
      remaining: i.remaining,
      basePricePaise: Number(i.basePricePaise ?? 0),
      gstRate: Number(i.gstRate ?? 0),
    })),
  );
  const idle = (days: number) =>
    live.filter((i) => i.remaining > 0 && istDaysBetween(new Date(i.lastMovementAt ?? i.receivedAt ?? Date.now())) >= days);
  const idleValue = (days: number) =>
    fromPaise(
      idle(days).reduce(
        (sum, i) => sum + linePricing(Number(i.basePricePaise ?? 0), Number(i.gstRate ?? 0), i.remaining).basePaise,
        0,
      ),
    );
  const summary = {
    skus: live.length,
    outOfStock: live.filter((i) => i.remaining <= 0).length,
    ...valuation,
    aging: {
      d30: { skus: idle(30).length, base: idleValue(30) },
      d60: { skus: idle(60).length, base: idleValue(60) },
      d90: { skus: idle(90).length, base: idleValue(90) },
      d180: { skus: idle(180).length, base: idleValue(180) },
      d365: { skus: idle(365).length, base: idleValue(365) },
    },
  };

  // Table filter.
  const filter: Record<string, unknown> = { ...base };
  if (status === "active") filter.isActive = { $ne: false };
  if (status === "archived") filter.isActive = false;
  if (status === "out") {
    filter.isActive = { $ne: false };
    filter.remaining = 0;
  }
  if (agingDays) {
    filter.isActive = { $ne: false };
    filter.remaining = { $gt: 0 };
    // idleDays >= N  <=>  last movement before the end of the IST day N days ago.
    filter.lastMovementAt = { $lt: new Date(istDaysAgo(agingDays).getTime() + 86_400_000) };
  }
  const q = (filters.q || "").trim();
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    const clients = await Client.find({ $or: [{ name: rx }, { companyName: rx }, { mobile: rx }] })
      .select("_id")
      .limit(200)
      .lean();
    filter.$or = [{ sku: rx }, { name: rx }, { hsn: rx }, { clientId: { $in: clients.map((c) => c._id) } }];
  }

  const [total, rows] = await Promise.all([
    InventoryItem.countDocuments(filter),
    InventoryItem.find(filter)
      .sort(agingDays ? { lastMovementAt: 1 } : { skuNumber: -1, createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean<ItemRow[]>(),
  ]);
  const clients = await Client.find({ _id: { $in: rows.map((r) => r.clientId) } })
    .select("name companyName track planType")
    .lean();
  const names = new Map(clients.map((c) => [String(c._id), c.companyName || c.name || "Client"]));

  return {
    summary,
    filters: { track, status, aging: agingDays ? String(agingDays) : null, q },
    page,
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    items: rows.map((row) => toView(row, names.get(String(row.clientId)) ?? "Client")),
  };
}

export type AdminSaleRow = {
  id: string;
  clientId: string;
  clientName: string;
  sku: string;
  units: number;
  amount: number;
  soldAt: string;
  notes: string;
};

/** Company stock on hand, units sold out to clients, and recent sale rows. */
export async function getAdminStock(user: SessionUser) {
  await dbConnect();
  const rows = await InventoryItem.find({ pool: "admin" })
    .sort({ isActive: -1, skuNumber: -1 })
    .lean<ItemRow[]>();
  const items = rows.map((row) => toView(row, "Company"));
  const live = items.filter((item) => item.isActive);
  const valuation = stockValuation(
    live.map((i) => ({ remaining: i.remaining, basePricePaise: Math.round(i.basePrice * 100), gstRate: i.gstRate })),
  );

  const [sold] = await SaleLog.aggregate<{ units: number; amount: number; count: number }>([
    { $match: { source: "admin_stock" } },
    { $group: { _id: null, units: { $sum: "$units" }, amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);

  const recent = await SaleLog.find({ source: "admin_stock" }).sort({ soldAt: -1 }).limit(12).lean();
  const clientIds = recent.map((row) => row.clientId).filter(Boolean);
  const clients = await Client.find({ _id: { $in: clientIds } }).select("name companyName").lean();
  const names = new Map(clients.map((c) => [String(c._id), c.companyName || c.name || "Client"]));
  const sales: AdminSaleRow[] = recent.map((row) => ({
    id: idString(row._id),
    clientId: idString(row.clientId),
    clientName: names.get(String(row.clientId)) ?? "Client",
    sku: row.sku || "",
    units: Number(row.units ?? 0),
    amount: Number(row.amount ?? 0),
    soldAt: row.soldAt ? new Date(row.soldAt).toISOString() : "",
    notes: row.notes || "",
  }));

  const match = await clientMatchFor(user);
  const assignable = await Client.find(match).select("name companyName").sort({ companyName: 1, name: 1 }).limit(500).lean();

  return {
    items,
    valuation,
    sold: {
      units: Number(sold?.units ?? 0),
      amount: Number(sold?.amount ?? 0),
      count: Number(sold?.count ?? 0),
    },
    sales,
    clients: assignable.map((c) => ({
      id: idString(c._id),
      name: c.companyName || c.name || "Client",
    })),
  };
}

/** Units and value sold from company stock to one client. Does not touch their own stock. */
export async function clientCompanySales(clientId: string) {
  await dbConnect();
  const [row] = await SaleLog.aggregate<{ units: number; amount: number; count: number }>([
    { $match: { clientId: new Types.ObjectId(clientId), source: "admin_stock" } },
    { $group: { _id: null, units: { $sum: "$units" }, amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);
  return {
    units: Number(row?.units ?? 0),
    amount: Number(row?.amount ?? 0),
    count: Number(row?.count ?? 0),
  };
}
