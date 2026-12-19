import { fromPaise, toPaise } from "@/lib/payments-math";
import type { Role } from "@/types";

/** Tax on a paise amount at a percent rate, rounded to the nearest paisa. */
export function gstOnPaise(basePaise: number, ratePercent: number) {
  return Math.round((basePaise * (Number(ratePercent) || 0)) / 100);
}

/**
 * Price for `units` of a SKU. Tax is computed once on the line (base x units), not per
 * unit, so rounding never accumulates. `discountPaise` is a line discount in paise and
 * never changes the SKU catalog price. Everything is integer paise until the edge.
 */
export function linePricing(unitBasePaise: number, gstRate: number, units: number, discountPaise = 0) {
  const qty = Math.max(0, Math.floor(units));
  const grossPaise = unitBasePaise * qty;
  const discount = Math.min(grossPaise, Math.max(0, Math.round(discountPaise)));
  const basePaise = grossPaise - discount;
  const gstPaise = gstOnPaise(basePaise, gstRate);
  return {
    units: qty,
    gross: fromPaise(grossPaise),
    discount: fromPaise(discount),
    base: fromPaise(basePaise),
    gst: fromPaise(gstPaise),
    total: fromPaise(basePaise + gstPaise),
    grossPaise,
    discountPaise: discount,
    basePaise,
    gstPaise,
    totalPaise: basePaise + gstPaise,
  };
}

/**
 * SKU-backed sales always use the catalog unit price. Account Specialists cannot
 * submit a different price; Admin and Manager submissions are ignored and the
 * catalog price is used instead. Discounts never change this value.
 */
export function lockedCatalogUnitPaise(
  catalogPaise: number,
  submittedRupees: number | string | undefined,
  role: Role,
) {
  const catalog = Math.max(0, Math.round(Number(catalogPaise) || 0));
  if (submittedRupees == null || String(submittedRupees) === "") return catalog;
  const submitted = Number(submittedRupees);
  if (!Number.isFinite(submitted) || submitted < 0) throw new Error("Enter a unit price");
  if (role === "ACCOUNT_SPECIALIST" && toPaise(submitted) !== catalog) {
    throw new Error("SKU unit price is locked to the catalog price");
  }
  return catalog;
}

/** Convert a line discount in rupees or percent into paise, clamped to the line subtotal. */
export function lineDiscountPaise(
  grossPaise: number,
  discount: number,
  mode: "amount" | "percent" = "amount",
) {
  const gross = Math.max(0, Math.round(grossPaise));
  const value = Number(discount);
  if (!Number.isFinite(value) || value < 0) throw new Error("Discount cannot be negative");
  const paise =
    mode === "percent"
      ? Math.round((gross * Math.min(100, value)) / 100)
      : toPaise(value);
  if (paise > gross) throw new Error("Discount cannot exceed the line amount");
  return paise;
}

export function unitPricing(unitBasePaise: number, gstRate: number) {
  const gstPaise = gstOnPaise(unitBasePaise, gstRate);
  return { base: fromPaise(unitBasePaise), gst: fromPaise(gstPaise), total: fromPaise(unitBasePaise + gstPaise) };
}

/** Value of the stock currently on hand, before and after GST. */
export function stockValuation(items: { remaining: number; basePricePaise: number; gstRate: number }[]) {
  let units = 0;
  let basePaise = 0;
  let gstPaise = 0;
  for (const item of items) {
    const line = linePricing(item.basePricePaise, item.gstRate, item.remaining);
    units += line.units;
    basePaise += line.basePaise;
    gstPaise += line.gstPaise;
  }
  return {
    units,
    base: fromPaise(basePaise),
    gst: fromPaise(gstPaise),
    total: fromPaise(basePaise + gstPaise),
  };
}

export { toPaise, fromPaise };
