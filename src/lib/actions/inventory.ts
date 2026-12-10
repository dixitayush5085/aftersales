"use server";

import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { logClientActivity } from "@/lib/activity";
import { istDateToInstant } from "@/lib/ist-date";
import { toPaise } from "@/lib/payments-math";
import { clientProofUrl } from "@/lib/proof";
import { nextSku } from "@/lib/sku";
import { isTrack, trackOf } from "@/lib/tracks";
import { assertCanAccessClient, requireUser, type SessionUser } from "@/lib/rbac";
import { Client } from "@/models/client";
import { InventoryItem, InventoryLot, StockMovement } from "@/models/ops";

/** Creating, editing, adjusting and archiving stock is Admin only. */
async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("Only Admin can change inventory");
  return user;
}

function refresh(clientId: string) {
  revalidatePath(`/clients/${clientId}`, "layout");
  revalidatePath("/inventory");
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
  const user = await requireAdmin();
  await dbConnect();
  const fields = parseFields(data);
  const item = await InventoryItem.findById(itemId).select("clientId sku").lean();
  if (!item) throw new Error("SKU not found");
  await InventoryItem.updateOne(
    { _id: itemId },
    { $set: { ...fields, ...(isTrack(data.track) ? { track: data.track } : {}) } },
  );
  await logClientActivity({
    clientId: String(item.clientId),
    actorId: user.id,
    kind: "stock",
    message: `Edited ${item.sku ?? "item"}. Price changes apply to future sales only`,
  });
  refresh(String(item.clientId));
}

/**
 * Admin correction. Positive: more stock arrived (raises received total and on-hand).
 * Negative: write-off / count correction (lowers on-hand only). The negative case is a
 * single conditional update, so on-hand can never go below zero.
 */
export async function adjustStock(itemId: string, delta: number, note: string) {
  const user = await requireAdmin();
  await dbConnect();
  const change = Math.trunc(Number(delta));
  if (!Number.isFinite(change) || change === 0) throw new Error("Enter a non-zero whole number");
  const reason = (note || "").trim();
  if (!reason) throw new Error("Give a reason");

  const updated = await InventoryItem.findOneAndUpdate(
    change > 0 ? { _id: itemId } : { _id: itemId, remaining: { $gte: -change } },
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
  await logClientActivity({
    clientId: String(updated.clientId),
    actorId: user.id,
    kind: "stock",
    message: `Stock ${change > 0 ? "+" : ""}${change} on ${updated.sku ?? updated.name}: ${reason}`,
  });
  refresh(String(updated.clientId));
}

/** Set on-hand to zero (keeps the SKU and all history). */
export async function zeroOutStockItem(itemId: string, note: string) {
  const user = await requireAdmin();
  await dbConnect();
  const reason = (note || "").trim();
  if (!reason) throw new Error("Give a reason");
  const before = await InventoryItem.findOneAndUpdate(
    { _id: itemId },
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
  await logClientActivity({
    clientId: String(before.clientId),
    actorId: user.id,
    kind: "stock",
    message: `Zeroed out ${before.sku ?? before.name} (${before.remaining} units): ${reason}`,
  });
  refresh(String(before.clientId));
}

/** Archive hides a SKU from selling and from valuation. Nothing is deleted. */
export async function setStockItemArchived(itemId: string, archived: boolean) {
  const user = await requireAdmin();
  await dbConnect();
  const item = await InventoryItem.findOneAndUpdate(
    { _id: itemId },
    archived
      ? { $set: { isActive: false, archivedAt: new Date(), archivedById: new Types.ObjectId(user.id) } }
      : { $set: { isActive: true, archivedAt: null, archivedById: null, lastMovementAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!item) throw new Error("SKU not found");
  await StockMovement.create({
    itemId: item._id,
    clientId: item.clientId,
    type: archived ? "archive" : "restore",
    delta: 0,
    balanceAfter: item.remaining,
    actorId: user.id,
  });
  await logClientActivity({
    clientId: String(item.clientId),
    actorId: user.id,
    kind: "stock",
    message: `${archived ? "Archived" : "Restored"} ${item.sku ?? item.name}`,
  });
  refresh(String(item.clientId));
}
