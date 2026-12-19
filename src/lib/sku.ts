import { Counter, InventoryItem } from "@/models/ops";
import { SKU_PREFIX, SKU_START } from "@/types";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive unique SKU names within company stock, or within one client's booked stock. */
export async function assertUniqueSkuName(
  name: string,
  scope: { pool: "admin" | "client"; clientId?: string | null; excludeId?: string },
) {
  const trimmed = name.trim();
  const filter: Record<string, unknown> = {
    name: { $regex: `^${escapeRegex(trimmed)}$`, $options: "i" },
    pool: scope.pool === "admin" ? "admin" : { $ne: "admin" },
  };
  if (scope.pool === "client") filter.clientId = scope.clientId;
  if (scope.excludeId) filter._id = { $ne: scope.excludeId };
  const clash = await InventoryItem.findOne(filter).select("sku name").lean();
  if (clash) throw new Error(`A SKU named "${clash.name}" already exists`);
}

const COUNTER_ID = "sku";

/**
 * Next SKU, e.g. "SKU-1001". The serial comes from one atomic `$inc` on a counter
 * document, so two simultaneous requests can never receive the same number. The counter
 * is seeded to START - 1 once (idempotent), making the first SKU 1001. A failed insert
 * after this call leaves a gap, never a duplicate; the unique index on `sku` is the backstop.
 */
export async function nextSku() {
  try {
    await Counter.updateOne({ _id: COUNTER_ID }, { $setOnInsert: { seq: SKU_START - 1 } }, { upsert: true });
  } catch (error) {
    // Two first-ever callers racing the seed: the loser sees a duplicate key. Safe to ignore.
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const counter = await Counter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $inc: { seq: 1 } },
    { returnDocument: "after" },
  );
  const serial = Number(counter?.seq);
  if (!Number.isInteger(serial)) throw new Error("Could not generate a SKU");
  return { sku: `${SKU_PREFIX}-${serial}`, serial };
}
