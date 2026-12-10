import { Types } from "mongoose";
import { linePricing } from "@/lib/inventory-math";
import { round2, toPaise } from "@/lib/payments-math";
import { InventoryItem, SaleLog, StockMovement } from "@/models/ops";

/**
 * Deduct company stock and write the client sale. Caller has already checked access.
 * One conditional update so remaining cannot go negative.
 */
export async function recordCompanyStockSale(input: {
  clientId: string;
  actorId: string;
  itemId: string;
  units: number;
  /** Rupees per unit, excluding GST. Omit to use the catalog base price. */
  unitPrice?: number;
  amount?: number;
  notes: string;
  proofUrl: string;
  now: Date;
}) {
  if (!Types.ObjectId.isValid(input.itemId)) throw new Error("Choose an item");
  const units = Number(input.units);
  if (!Number.isInteger(units) || units < 1) throw new Error("Units must be a whole number, at least 1");

  const item = await InventoryItem.findOneAndUpdate(
    {
      _id: input.itemId,
      pool: "admin",
      isActive: true,
      remaining: { $gte: units },
    },
    { $inc: { remaining: -units }, $set: { lastMovementAt: input.now } },
    { returnDocument: "after" },
  );
  if (!item) {
    const current = await InventoryItem.findOne({ _id: input.itemId, pool: "admin" })
      .select("remaining isActive sku")
      .lean();
    if (!current || !current.isActive) throw new Error("That item is not in stock");
    if (current.remaining <= 0) throw new Error(`${current.sku ?? "This item"} is out of stock`);
    throw new Error(`Only ${current.remaining} in stock for ${current.sku ?? "this item"}`);
  }

  let unitBasePaise = item.basePricePaise;
  if (input.unitPrice != null && String(input.unitPrice) !== "") {
    const price = Number(input.unitPrice);
    if (!Number.isFinite(price) || price < 0) throw new Error("Enter a unit price");
    unitBasePaise = toPaise(price);
  }
  const pricing = linePricing(unitBasePaise, item.gstRate, units);
  const amount = input.amount && input.amount > 0 ? round2(input.amount) : pricing.total;
  if (amount <= 0) throw new Error("Sale amount is required");

  let sale;
  try {
    sale = await SaleLog.create({
      clientId: input.clientId,
      userId: input.actorId,
      amount,
      units,
      itemId: item._id,
      source: "admin_stock",
      sku: item.sku ?? "",
      unitBasePricePaise: unitBasePaise,
      gstRate: item.gstRate,
      notes: input.notes,
      proofUrl: input.proofUrl,
      soldAt: input.now,
    });
  } catch (error) {
    await InventoryItem.updateOne({ _id: item._id }, { $inc: { remaining: units } });
    throw error;
  }

  await StockMovement.create({
    itemId: item._id,
    clientId: null,
    buyerClientId: input.clientId,
    type: "sale",
    delta: -units,
    balanceAfter: item.remaining,
    refId: sale._id,
    actorId: input.actorId,
    at: input.now,
  });

  return { saleId: String(sale._id), amount, units, sku: item.sku ?? "", name: item.name, remaining: item.remaining };
}
