import { fromPaise, toPaise } from "@/lib/payments-math";

/** Tax on a paise amount at a percent rate, rounded to the nearest paisa. */
export function gstOnPaise(basePaise: number, ratePercent: number) {
  return Math.round((basePaise * (Number(ratePercent) || 0)) / 100);
}

/**
 * Price for `units` of a SKU. Tax is computed once on the line (base x units), not per
 * unit, so rounding never accumulates. Everything is integer paise until the edge.
 */
export function linePricing(unitBasePaise: number, gstRate: number, units: number) {
  const qty = Math.max(0, Math.floor(units));
  const basePaise = unitBasePaise * qty;
  const gstPaise = gstOnPaise(basePaise, gstRate);
  return {
    units: qty,
    base: fromPaise(basePaise),
    gst: fromPaise(gstPaise),
    total: fromPaise(basePaise + gstPaise),
    basePaise,
    gstPaise,
    totalPaise: basePaise + gstPaise,
  };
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
