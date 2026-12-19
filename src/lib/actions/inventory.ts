"use server";

import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { logClientActivity } from "@/lib/activity";
import { istDateToInstant } from "@/lib/ist-date";
import { formatInr } from "@/lib/format";
import { linePricing } from "@/lib/inventory-math";
import { toPaise } from "@/lib/payments-math";
import { clientProofUrl } from "@/lib/proof";
import { assertUniqueSkuName, nextSku } from "@/lib/sku";
import { isTrack, trackOf } from "@/lib/tracks";
import { assertCanAccessClient, requireUser, type SessionUser } from "@/lib/rbac";
import { Client } from "@/models/client";
import { InventoryItem, InventoryLot, SaleLog, StockMovement } from "@/models/ops";

/** Creating, editing, adjusting and archiving a client's own stock is Admin only. */
async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("Only Admin can change inventory");
  return user;
}

/** Company (admin) stock: Admin and Manager. */
async function requireStockWriter(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN" && user.role !== "MANAGER") {
    throw new Error("Only Admin or Manager can change company stock");
  }
  return user;
}

async function requireItemWriter(item: { pool?: string | null }): Promise<SessionUser> {
  if (item.pool === "admin") return requireStockWriter();
  return requireAdmin();
}

function refresh(clientId: string | null | undefined) {
  try {
    if (clientId) revalidatePath(`/clients/${clientId}`, "layout");
    revalidatePath("/inventory");
  } catch {
    // Outside a Next request (scripts) there is nothing to revalidate.
  }
}

type ItemFields = {
  name: string;
  hsn?: string;
  gstRate: number;
  /** Rupees, excluding GST. */
  basePrice: number;
  notes?: string;
  track?: string;
};

function parseFields(data: ItemFields) {
  const name = (data.name || "").trim();
  if (!name) throw new Error("SKU name is required");
  const hsn = (data.hsn || "").trim();
  if (hsn && !/^\d{4,8}$/.test(hsn)) throw new Error("HSN must be 4 to 8 digits");
  const gstRate = Number(data.gstRate);
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) throw new Error("Enter a GST rate between 0 and 100");
  const price = Number(data.basePrice);
  if (!Number.isFinite(price) || price < 0) throw new Error("Enter the base price (excluding GST)");
  if (data.track && !isTrack(data.track)) throw new Error("Invalid track");
  return { name, hsn, gstRate, basePricePaise: toPaise(price), notes: (data.notes || "").trim() };
}

export async function createStockItem(
  clientId: string,
  data: ItemFields & {
    quantity: number;
    /** IST calendar date "YYYY-MM-DD". Defaults to today. */
    receivedOn?: string;
    lotNotes?: string;
    proofUrl?: string;
  },
) {
  const user = await requireAdmin();
  await assertCanAccessClient(user, clientId);
  await dbConnect();

  const fields = parseFields(data);
  const quantity = Number(data.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a whole number, at least 1");

  const receivedAt = data.receivedOn ? istDateToInstant(data.receivedOn) : new Date();
  if (!receivedAt) throw new Error("Enter a valid received date");
  if (receivedAt.getTime() > Date.now() + 60_000) throw new Error("Received date cannot be in the future");

  const client = await Client.findById(clientId).select("track planType lifecycleStatus").lean();
  if (!client || client.lifecycleStatus !== "active") throw new Error("Client not found");
  await assertUniqueSkuName(fields.name, { pool: "client", clientId });
  const track = isTrack(data.track) ? data.track : trackOf(client);

  const lot = await InventoryLot.create({
    clientId,
    purchasedAt: receivedAt,
    notes: (data.lotNotes || "").trim(),
    proofUrl: clientProofUrl(clientId, data.proofUrl),
    amount: Number(((fields.basePricePaise * quantity) / 100).toFixed(2)),
    createdById: user.id,
  });

  const { sku, serial } = await nextSku();
  const item = await InventoryItem.create({
    lotId: lot._id,
    clientId,
    sku,
    skuNumber: serial,
    pool: "client",
    ...fields,
    track,
    quantity,
    remaining: quantity,
    receivedAt,
    lastMovementAt: new Date(),
    isActive: true,
  });

  await StockMovement.create({
    itemId: item._id,
    clientId,
    type: "stock_in",
    delta: quantity,
    balanceAfter: quantity,
    refId: lot._id,
    note: fields.notes,
    actorId: user.id,
  });
  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "stock",
    message: `Added ${quantity} × ${fields.name} (${sku})`,
  });
  refresh(clientId);
  return { id: String(item._id), sku };
}

export async function updateStockItem(itemId: string, data: ItemFields) {
  await dbConnect();
  const fields = parseFields(data);
  const item = await InventoryItem.findById(itemId).select("clientId sku pool").lean();
  if (!item) throw new Error("SKU not found");
  const user = await requireItemWriter(item);
  await assertUniqueSkuName(fields.name, {
    pool: item.pool === "admin" ? "admin" : "client",
    clientId: item.clientId ? String(item.clientId) : null,
    excludeId: itemId,
  });
  await InventoryItem.updateOne(
    { _id: itemId },
    { $set: { ...fields, ...(isTrack(data.track) ? { track: data.track } : {}) } },
  );
  if (item.clientId) {
    await logClientActivity({
      clientId: String(item.clientId),
      actorId: user.id,
      kind: "stock",
      message: `Edited ${item.sku ?? "item"}. Price changes apply to future sales only`,
    });
  }
  refresh(item.clientId ? String(item.clientId) : null);
}

/**
 * Admin correction. Positive: more stock arrived (raises received total and on-hand).
 * Negative: write-off / count correction (lowers on-hand only). The negative case is a
 * single conditional update, so on-hand can never go below zero.
 */
export async function adjustStock(itemId: string, delta: number, note: string) {
  await dbConnect();
  const current = await InventoryItem.findById(itemId).select("pool isActive").lean();
  if (!current) throw new Error("SKU not found");
  if (current.isActive === false) throw new Error("Restore this SKU before adjusting stock");
  const user = await requireItemWriter(current);
  const change = Math.trunc(Number(delta));
  if (!Number.isFinite(change) || change === 0) throw new Error("Enter a non-zero whole number");
  const reason = (note || "").trim();
  if (!reason) throw new Error("Give a reason");

  const updated = await InventoryItem.findOneAndUpdate(
    change > 0 ? { _id: itemId, isActive: { $ne: false } } : { _id: itemId, isActive: { $ne: false }, remaining: { $gte: -change } },
    {
      $inc: change > 0 ? { remaining: change, quantity: change } : { remaining: change },
      $set: { lastMovementAt: new Date() },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw new Error("Not enough stock to remove that many units");

  await StockMovement.create({
    itemId: updated._id,
    clientId: updated.clientId,
    type: "adjust",
    delta: change,
    balanceAfter: updated.remaining,
    note: reason,
    actorId: user.id,
  });
  if (updated.clientId) {
    await logClientActivity({
      clientId: String(updated.clientId),
      actorId: user.id,
      kind: "stock",
      message: `Stock ${change > 0 ? "+" : ""}${change} on ${updated.sku ?? updated.name}: ${reason}`,
    });
  }
  refresh(updated.clientId ? String(updated.clientId) : null);
}

/** Set on-hand to zero (keeps the SKU and all history). */
export async function zeroOutStockItem(itemId: string, note: string) {
  await dbConnect();
  const current = await InventoryItem.findById(itemId).select("pool isActive remaining").lean();
  if (!current) throw new Error("SKU not found");
  if (current.isActive === false) throw new Error("Restore this SKU before zeroing stock");
  const user = await requireItemWriter(current);
  const reason = (note || "").trim();
  if (!reason) throw new Error("Give a reason");
  if (Number(current.remaining ?? 0) <= 0) return;
  const before = await InventoryItem.findOneAndUpdate(
    { _id: itemId, isActive: { $ne: false } },
    { $set: { remaining: 0, lastMovementAt: new Date() } },
    { returnDocument: "before" },
  );
  if (!before) throw new Error("SKU not found");
  await StockMovement.create({
    itemId: before._id,
    clientId: before.clientId,
    type: "zero_out",
    delta: -before.remaining,
    balanceAfter: 0,
    note: reason,
    actorId: user.id,
  });
  if (before.clientId) {
    await logClientActivity({
      clientId: String(before.clientId),
      actorId: user.id,
      kind: "stock",
      message: `Zeroed out ${before.sku ?? before.name} (${before.remaining} units): ${reason}`,
    });
  }
  refresh(before.clientId ? String(before.clientId) : null);
}

/** Archive hides a SKU from selling and from valuation. Nothing is deleted. */
export async function setStockItemArchived(itemId: string, archived: boolean) {
  await dbConnect();
  const current = await InventoryItem.findById(itemId).select("pool isActive clientId sku name remaining").lean();
  if (!current) throw new Error("SKU not found");
  const user = await requireItemWriter(current);
  const alreadyArchived = current.isActive === false;
  if (archived === alreadyArchived) return;
  const item = await InventoryItem.findOneAndUpdate(
    { _id: itemId, isActive: archived ? { $ne: false } : false },
    archived
      ? { $set: { isActive: false, archivedAt: new Date(), archivedById: new Types.ObjectId(user.id) } }
      : { $set: { isActive: true, archivedAt: null, archivedById: null, lastMovementAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!item) return;
  await StockMovement.create({
    itemId: item._id,
    clientId: item.clientId,
    type: archived ? "archive" : "restore",
    delta: 0,
    balanceAfter: item.remaining,
    actorId: user.id,
  });
  if (item.clientId) {
    await logClientActivity({
      clientId: String(item.clientId),
      actorId: user.id,
      kind: "stock",
      message: `${archived ? "Archived" : "Restored"} ${item.sku ?? item.name}`,
    });
  }
  refresh(item.clientId ? String(item.clientId) : null);
}

/** Add a SKU into the company pool. It is not attached to a client. */
export async function createAdminStock(
  data: ItemFields & {
    quantity: number;
    receivedOn?: string;
    lotNotes?: string;
    /** Admin only. Ignored for managers. */
    purchaseCost?: number;
  },
) {
  const user = await requireStockWriter();
  await dbConnect();
  const fields = parseFields(data);
  await assertUniqueSkuName(fields.name, { pool: "admin" });
  const quantity = Number(data.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a whole number, at least 1");
  const receivedAt = data.receivedOn ? istDateToInstant(data.receivedOn) : new Date();
  if (!receivedAt) throw new Error("Enter a valid received date");
  if (receivedAt.getTime() > Date.now() + 60_000) throw new Error("Received date cannot be in the future");

  const lot = await InventoryLot.create({
    clientId: null,
    purchasedAt: receivedAt,
    notes: (data.lotNotes || "").trim(),
    amount: Number(((fields.basePricePaise * quantity) / 100).toFixed(2)),
    createdById: user.id,
  });
  const { sku, serial } = await nextSku();
  const item = await InventoryItem.create({
    lotId: lot._id,
    pool: "admin",
    clientId: null,
    sku,
    skuNumber: serial,
    ...fields,
    track: isTrack(data.track) ? data.track : "all_platforms",
    quantity,
    remaining: quantity,
    ...(user.role === "ADMIN" && data.purchaseCost != null && Number(data.purchaseCost) >= 0
      ? { purchaseCostPaise: toPaise(Number(data.purchaseCost)) }
      : {}),
    receivedAt,
    lastMovementAt: new Date(),
    isActive: true,
  });
  await StockMovement.create({
    itemId: item._id,
    clientId: null,
    type: "stock_in",
    delta: quantity,
    balanceAfter: quantity,
    refId: lot._id,
    note: fields.notes,
    actorId: user.id,
  });
  refresh(null);
  return { id: String(item._id), sku };
}

/**
 * Sell company stock to a client. Deducts admin on-hand and writes a sale on that client.
 * Client stock is left unchanged unless `addToClientStock` is set.
 */
export async function recordAdminSaleToClient(data: {
  itemId: string;
  clientId: string;
  units: number;
  /** Rupees per unit, excluding GST. Omit to use the SKU base price. */
  unitPrice?: number;
  notes?: string;
  addToClientStock?: boolean;
}) {
  const user = await requireStockWriter();
  await dbConnect();
  if (!Types.ObjectId.isValid(data.itemId)) throw new Error("Choose a SKU");
  if (!Types.ObjectId.isValid(data.clientId)) throw new Error("Choose a client");
  await assertCanAccessClient(user, data.clientId);

  const units = Number(data.units);
  if (!Number.isInteger(units) || units < 1) throw new Error("Quantity must be a whole number, at least 1");
  const notes = (data.notes || "").trim();
  const now = new Date();
  if (data.unitPrice != null && String(data.unitPrice) !== "") {
    const price = Number(data.unitPrice);
    if (!Number.isFinite(price) || price < 0) throw new Error("Enter a sale price (excluding GST)");
  }

  const item = await InventoryItem.findOneAndUpdate(
    {
      _id: data.itemId,
      pool: "admin",
      isActive: true,
      remaining: { $gte: units },
    },
    { $inc: { remaining: -units }, $set: { lastMovementAt: now } },
    { returnDocument: "after" },
  );
  if (!item) {
    const current = await InventoryItem.findOne({ _id: data.itemId, pool: "admin" })
      .select("remaining isActive sku")
      .lean();
    if (!current || current.isActive === false) throw new Error("That SKU is not in company stock");
    if (current.remaining <= 0) throw new Error(`${current.sku ?? "SKU"} is out of stock`);
    throw new Error(`Only ${current.remaining} in company stock for ${current.sku ?? "this SKU"}`);
  }

  let unitBasePaise = item.basePricePaise;
  if (data.unitPrice != null && String(data.unitPrice) !== "") {
    unitBasePaise = toPaise(Number(data.unitPrice));
  }
  const pricing = linePricing(unitBasePaise, item.gstRate, units);

  let sale;
  try {
    sale = await SaleLog.create({
      clientId: data.clientId,
      userId: user.id,
      amount: pricing.total,
      units,
      itemId: item._id,
      source: "admin_stock",
      sku: item.sku ?? "",
      unitBasePricePaise: unitBasePaise,
      gstRate: item.gstRate,
      notes,
      soldAt: now,
    });
  } catch (error) {
    await InventoryItem.updateOne({ _id: item._id }, { $inc: { remaining: units } });
    throw error;
  }

  await StockMovement.create({
    itemId: item._id,
    clientId: null,
    buyerClientId: data.clientId,
    type: "sale",
    delta: -units,
    balanceAfter: item.remaining,
    refId: sale._id,
    note: notes,
    actorId: user.id,
    at: now,
  });

  if (data.addToClientStock) {
    try {
      const lot = await InventoryLot.create({
        clientId: data.clientId,
        purchasedAt: now,
        notes: `Received from company stock sale ${item.sku ?? item.name}`,
        amount: Number(pricing.base.toFixed(2)),
        createdById: user.id,
      });
      const { sku, serial } = await nextSku();
      let bookedName = item.name;
      try {
        await assertUniqueSkuName(bookedName, { pool: "client", clientId: data.clientId });
      } catch {
        bookedName = `${item.name} (${item.sku ?? sku})`;
        await assertUniqueSkuName(bookedName, { pool: "client", clientId: data.clientId });
      }
      const clientItem = await InventoryItem.create({
        lotId: lot._id,
        pool: "client",
        clientId: data.clientId,
        sku,
        skuNumber: serial,
        name: bookedName,
        hsn: item.hsn,
        gstRate: item.gstRate,
        basePricePaise: unitBasePaise,
        notes: notes || `From company stock ${item.sku ?? ""}`.trim(),
        track: item.track,
        quantity: units,
        remaining: units,
        receivedAt: now,
        lastMovementAt: now,
        isActive: true,
      });
      await StockMovement.create({
        itemId: clientItem._id,
        clientId: data.clientId,
        type: "stock_in",
        delta: units,
        balanceAfter: units,
        refId: sale._id,
        note: `Copied from company sale of ${item.sku ?? item.name}`,
        actorId: user.id,
        at: now,
      });
    } catch (error) {
      await InventoryItem.updateOne({ _id: item._id }, { $inc: { remaining: units } });
      await SaleLog.deleteOne({ _id: sale._id });
      await StockMovement.deleteOne({ refId: sale._id, type: "sale" });
      throw error;
    }
  }

  await logClientActivity({
    clientId: data.clientId,
    actorId: user.id,
    kind: "sale",
    message: `Company stock sale ${formatInr(pricing.total)} · ${units} × ${item.sku ?? item.name}`,
  });
  refresh(data.clientId);
  return { saleId: String(sale._id), remaining: item.remaining };
}
