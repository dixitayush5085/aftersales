import type { GstTreatment, PaymentStatus } from "@/types";

/** All money maths runs in integer paise so installments never drift. */
export const toPaise = (rupees: number) => Math.round((Number(rupees) || 0) * 100);
export const fromPaise = (paise: number) => Math.round(paise) / 100;
export const round2 = (rupees: number) => fromPaise(toPaise(rupees));

export function validGstRate(rate: unknown): rate is number {
  return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 && rate <= 100;
}

/** Split a GST-inclusive gross amount into taxable base and GST. */
export function splitGross(gross: number, treatment: GstTreatment, ratePercent: number | null | undefined) {
  const grossPaise = toPaise(gross);
  if (treatment === "none" || !validGstRate(ratePercent) || ratePercent <= 0) {
    return { gross: fromPaise(grossPaise), taxable: fromPaise(grossPaise), gst: 0, rate: 0 };
  }
  const taxablePaise = Math.round((grossPaise * 100) / (100 + ratePercent));
  return {
    gross: fromPaise(grossPaise),
    taxable: fromPaise(taxablePaise),
    gst: fromPaise(grossPaise - taxablePaise),
    rate: ratePercent,
  };
}

export type PaymentLike = {
  amount: number;
  taxableAmount?: number | null;
  gstAmount?: number | null;
  voidedAt?: Date | string | null;
};

/**
 * Contract total (Client.salesAmount, treated as GST-inclusive) minus every
 * non-voided payment. Pending never goes below zero; any excess is `overpaid`.
 */
export function summarizePayments(total: number, payments: PaymentLike[]) {
  const live = payments.filter((p) => !p.voidedAt);
  const totalPaise = toPaise(total);
  const paidPaise = live.reduce((sum, p) => sum + toPaise(p.amount), 0);
  const gstPaise = live.reduce((sum, p) => sum + toPaise(p.gstAmount ?? 0), 0);
  const taxablePaise = live.reduce((sum, p) => sum + toPaise(p.taxableAmount ?? p.amount), 0);
  // Pending is always plan/contract minus live payments, never below zero.
  const pendingPaise = Math.max(0, totalPaise - paidPaise);
  const overpaidPaise = Math.max(0, paidPaise - totalPaise);
  return {
    total: fromPaise(totalPaise),
    paid: fromPaise(paidPaise),
    pending: fromPaise(pendingPaise),
    overpaid: fromPaise(overpaidPaise),
    gstPaid: fromPaise(gstPaise),
    taxablePaid: fromPaise(taxablePaise),
    count: live.length,
    percentPaid: totalPaise > 0 ? Math.min(100, Math.round((paidPaise / totalPaise) * 100)) : 0,
    status: paymentStatus(totalPaise, paidPaise),
  };
}

export function paymentStatus(totalPaise: number, paidPaise: number): PaymentStatus {
  if (paidPaise <= 0) return "unpaid";
  if (totalPaise > 0 && paidPaise > totalPaise) return "overpaid";
  if (totalPaise > 0 && paidPaise < totalPaise) return "partial";
  return "paid";
}
