import { Types } from "mongoose";
import { lineDiscountPaise, linePricing, lockedCatalogUnitPaise } from "@/lib/inventory-math";
import { fromPaise, round2, toPaise } from "@/lib/payments-math";
import { InventoryItem, SaleLog, StockMovement } from "@/models/ops";
import { User } from "@/models/user";
import { normalizeRole, type Role } from "@/types";

export type SaleLineInput = {
  itemId?: string;
  units?: number;
  /** Ignored for SKU lines. The catalog base price is always used. */
  unitPrice?: number;
  /** Line discount in rupees, applied after unit price × units. Does not change the SKU base price. */
  discount?: number;
  /** Lump amount for a general (no SKU) line. */
  amount?: number;
  /** "included" charges the SKU GST rate. "none" records the line with no tax. */
  gstTreatment?: "included" | "none";
  notes?: string;
};

type Claimed = {
  item: {
    _id: Types.ObjectId;
    sku?: string | null;
    name: string;
    hsn?: string | null;
    gstRate: number;
    basePricePaise: number;
    remaining: number;
  };
  units: number;
  unitBasePaise: number;
  catalogUnitBasePaise: number;
  discountPaise: number;
  gstRate: number;
  gstTreatment: "included" | "none";
  pricing: ReturnType<typeof linePricing>;
};

function discountPaiseOf(line: SaleLineInput, grossPaise: number) {
  return lineDiscountPaise(grossPaise, Number(line.discount ?? 0), "amount");
}

async function claimLine(
  line: SaleLineInput,
  now: Date,
  actorRole: Role,
): Promise<Claimed | { general: true; amount: number; units: number; discount: number; gstTreatment: "included" | "none" }> {
  if (!line.itemId) {
    const gross = round2(Number(line.amount) || 0);
    if (!(gross > 0)) throw new Error("Sale amount is required");
    const discountPaise = discountPaiseOf(line, toPaise(gross));
    const amount = fromPaise(toPaise(gross) - discountPaise);
    if (!(amount > 0)) throw new Error("Sale amount is required");
    const units = Math.max(0, Math.floor(Number(line.units) || 0));
    return { general: true, amount, units, discount: discountPaise / 100, gstTreatment: line.gstTreatment === "none" ? "none" : "included" };
  }
  if (!Types.ObjectId.isValid(line.itemId)) throw new Error("Choose an item");
  const units = Number(line.units);
  if (!Number.isInteger(units) || units < 1) throw new Error("Units must be a whole number, at least 1");

  const item = await InventoryItem.findOneAndUpdate(
    { _id: line.itemId, pool: "admin", isActive: true, remaining: { $gte: units } },
    { $inc: { remaining: -units }, $set: { lastMovementAt: now } },
    { returnDocument: "after" },
  );
  if (!item) {
    const current = await InventoryItem.findOne({ _id: line.itemId, pool: "admin" }).select("remaining isActive sku").lean();
    if (!current || current.isActive === false) throw new Error("That item is not in stock");
    if (current.remaining <= 0) throw new Error(`${current.sku ?? "This item"} is out of stock`);
    throw new Error(`Only ${current.remaining} in stock for ${current.sku ?? "this item"}`);
  }

  try {
    const unitBasePaise = lockedCatalogUnitPaise(item.basePricePaise, line.unitPrice, actorRole);
    const gstTreatment = line.gstTreatment === "none" ? "none" : "included";
    const gstRate = gstTreatment === "none" ? 0 : Number(item.gstRate ?? 0);
    const discountPaise = discountPaiseOf(line, unitBasePaise * units);
    const pricing = linePricing(unitBasePaise, gstRate, units, discountPaise);
    if (pricing.total <= 0) throw new Error("Sale amount is required");
    return {
      item: {
        _id: item._id,
        sku: item.sku,
        name: item.name,
        hsn: item.hsn,
        gstRate: Number(item.gstRate ?? 0),
        basePricePaise: item.basePricePaise,
        remaining: item.remaining,
      },
      units,
      unitBasePaise,
      catalogUnitBasePaise: item.basePricePaise,
      discountPaise,
      gstRate,
      gstTreatment,
      pricing,
    };
  } catch (error) {
    await InventoryItem.updateOne({ _id: item._id }, { $inc: { remaining: units } });
    throw error;
  }
}

async function release(claimed: Claimed) {
  await InventoryItem.updateOne({ _id: claimed.item._id }, { $inc: { remaining: claimed.units } });
}

/**
 * One sale, one or more lines. Stock lines deduct company stock. A failed later line
 * puts back anything already taken. Existing single-line callers can pass one line.
 */
export async function recordSaleLines(input: {
  clientId: string;
  actorId: string;
  lines: SaleLineInput[];
  notes: string;
  proofUrl: string;
  now: Date;
}) {
  if (!input.lines.length) throw new Error("Add at least one line");
  const actor = await User.findById(input.actorId).select("managerId role").lean();
  const managerId = actor?.managerId ?? null;
  const actorRole = normalizeRole(String(actor?.role ?? "ACCOUNT_SPECIALIST"));
  const saleGroupId = new Types.ObjectId();
  const taken: Claimed[] = [];
  const prepared: Array<Claimed | { general: true; amount: number; units: number; discount: number; gstTreatment: "included" | "none" }> = [];

  try {
    for (const line of input.lines) {
      const result = await claimLine(line, input.now, actorRole);
      prepared.push(result);
      if (!("general" in result)) taken.push(result);
    }
  } catch (error) {
    for (const row of taken) await release(row);
    throw error;
  }

  const ids: string[] = [];
  try {
    for (const row of prepared) {
      if ("general" in row) {
        const sale = await SaleLog.create({
          clientId: input.clientId,
          userId: input.actorId,
          managerId,
          saleGroupId,
          amount: row.amount,
          units: row.units,
          source: "client_stock",
          gstTreatment: row.gstTreatment,
          gstRate: 0,
          discountAmount: row.discount,
          notes: input.notes,
          proofUrl: input.proofUrl,
          soldAt: input.now,
        });
        ids.push(String(sale._id));
        continue;
      }
      const sale = await SaleLog.create({
        clientId: input.clientId,
        userId: input.actorId,
        managerId,
        saleGroupId,
        amount: row.pricing.total,
        units: row.units,
        itemId: row.item._id,
        source: "admin_stock",
        sku: row.item.sku ?? "",
        hsn: row.item.hsn ?? "",
        unitBasePricePaise: row.unitBasePaise,
        catalogUnitBasePaise: row.catalogUnitBasePaise,
        discountAmount: row.pricing.discount,
        gstRate: row.gstRate,
        gstTreatment: row.gstTreatment,
        taxableAmount: row.pricing.base,
        gstAmount: row.pricing.gst,
        notes: input.notes,
        proofUrl: input.proofUrl,
        soldAt: input.now,
      });
      await StockMovement.create({
        itemId: row.item._id,
        clientId: null,
        buyerClientId: input.clientId,
        type: "sale",
        delta: -row.units,
        balanceAfter: row.item.remaining,
        refId: sale._id,
        note: input.notes,
        actorId: input.actorId,
        at: input.now,
      });
      ids.push(String(sale._id));
    }
  } catch (error) {
    await SaleLog.deleteMany({ saleGroupId });
    await StockMovement.deleteMany({ refId: { $in: ids } });
    for (const row of taken) await release(row);
    throw error;
  }

  const amount = round2(prepared.reduce((sum, row) => sum + ("general" in row ? row.amount : row.pricing.total), 0));
  const units = prepared.reduce((sum, row) => sum + ("general" in row ? row.units : row.units), 0);
  const discountAmount = round2(
    prepared.reduce((sum, row) => sum + ("general" in row ? row.discount : row.pricing.discount), 0),
  );
  const first = prepared.find((row) => !("general" in row)) as Claimed | undefined;
  return {
    saleGroupId: String(saleGroupId),
    saleId: ids[0],
    amount,
    units,
    discountAmount,
    sku: first?.item.sku ?? "",
    name: first?.item.name ?? "",
    remaining: first?.item.remaining ?? 0,
    lines: ids.length,
  };
}

/** Backwards-compatible single stock line. */
export async function recordCompanyStockSale(input: {
  clientId: string;
  actorId: string;
  itemId: string;
  units: number;
  unitPrice?: number;
  amount?: number;
  gstTreatment?: "included" | "none";
  notes: string;
  proofUrl: string;
  now: Date;
}) {
  return recordSaleLines({
    clientId: input.clientId,
    actorId: input.actorId,
    notes: input.notes,
    proofUrl: input.proofUrl,
    now: input.now,
    lines: [
      {
        itemId: input.itemId,
        units: input.units,
        unitPrice: input.unitPrice,
        gstTreatment: input.gstTreatment,
      },
    ],
  });
}

/** Put stock back and mark every line in the group void. */
export async function voidSaleGroup(saleGroupId: string, actorId: string) {
  if (!Types.ObjectId.isValid(saleGroupId)) throw new Error("Sale not found");
  const lines = await SaleLog.find({ saleGroupId, voidedAt: null });
  if (!lines.length) throw new Error("Sale not found");
  const now = new Date();
  for (const line of lines) {
    if (line.itemId && line.units > 0 && line.source === "admin_stock") {
      const item = await InventoryItem.findOneAndUpdate(
        { _id: line.itemId },
        { $inc: { remaining: line.units }, $set: { lastMovementAt: now } },
        { returnDocument: "after" },
      );
      if (item) {
        await StockMovement.create({
          itemId: item._id,
          clientId: null,
          buyerClientId: line.clientId,
          type: "adjust",
          delta: line.units,
          balanceAfter: item.remaining,
          refId: line._id,
          note: "Sale voided",
          actorId,
          at: now,
        });
      }
    }
    line.voidedAt = now;
    line.voidedById = new Types.ObjectId(actorId);
    await line.save();
  }
}
