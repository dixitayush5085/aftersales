import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import {
  clampPeriodForRole,
  periodFilter,
  periodKey,
  periodLabel,
  type MonthRange,
  type Period,
} from "@/lib/ist-date";
import { fromPaise, summarizePayments, splitGross, toPaise } from "@/lib/payments-math";
import { Client } from "@/models/client";
import { Payment } from "@/models/payment";
import { User } from "@/models/user";
import { idString } from "@/lib/utils";
import type { GstTreatment, PaymentMode, Role } from "@/types";

const PAGE_SIZE = 50;

/** Contract + paid-to-date for one client. All-time, voided entries excluded. */
export async function getPaymentSummary(clientId: string) {
  await dbConnect();
  const client = await Client.findById(clientId).select("salesAmount gstRate").lean();
  if (!client) return null;
  const rows = await Payment.find({ clientId: new Types.ObjectId(clientId), voidedAt: null })
    .select("amount taxableAmount gstAmount")
    .lean();
  const total = Number(client.salesAmount ?? 0);
  const gstRate = typeof client.gstRate === "number" ? client.gstRate : null;
  return {
    ...summarizePayments(total, rows),
    gstRate,
    // GST view of the whole contract (inclusive), when a rate is configured.
    contract: splitGross(total, gstRate ? "included" : "none", gstRate),
  };
}

export type PaymentSummary = NonNullable<Awaited<ReturnType<typeof getPaymentSummary>>>;

export async function listClientPayments(
  clientId: string,
  opts: { period: Period; page?: number; role: Role },
) {
  await dbConnect();
  // Enforced here as well as in the page, so no caller can skip the clamp.
  const period = clampPeriodForRole(opts.period, opts.role);
  const restricted = clampPeriodForRole({ kind: "all" }, opts.role).kind === "month";
  const page = Math.max(1, opts.page ?? 1);
  const clientObjectId = new Types.ObjectId(clientId);
  const filter = { clientId: clientObjectId, ...periodFilter("paidAt", period) };

  const [summary, total, rows, inPeriod] = await Promise.all([
    getPaymentSummary(clientId),
    Payment.countDocuments(filter),
    Payment.find(filter)
      .sort({ paidAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
    Payment.aggregate([
      { $match: { ...filter, voidedAt: null } },
      { $group: { _id: null, amount: { $sum: "$amount" }, gst: { $sum: "$gstAmount" } } },
    ]),
  ]);

  const people = new Map(
    (
      await User.find({
        _id: {
          $in: rows
            .flatMap((r) => [r.recordedById, r.voidedById])
            .filter((id): id is Types.ObjectId => Boolean(id)),
        },
      })
        .select("name")
        .lean()
    ).map((u) => [String(u._id), u.name]),
  );

  return {
    // Restricted roles keep the contract total and pending balance (also on the client
    // header) but get no paid-to-date breakdown, which would expose earlier months.
    summary:
      restricted && summary
        ? { ...summary, paid: 0, overpaid: 0, gstPaid: 0, taxablePaid: 0, count: 0 }
        : summary,
    restricted,
    period: periodKey(period),
    periodLabel: periodLabel(period),
    periodCollected: fromPaise(toPaise(Number(inPeriod[0]?.amount ?? 0))),
    periodGst: fromPaise(toPaise(Number(inPeriod[0]?.gst ?? 0))),
    page,
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    entries: rows.map((row) => ({
      id: idString(row._id),
      amount: Number(row.amount),
      taxableAmount: Number(row.taxableAmount ?? row.amount),
      gstAmount: Number(row.gstAmount ?? 0),
      gstRate: Number(row.gstRate ?? 0),
      gstTreatment: (row.gstTreatment || "none") as GstTreatment,
      mode: (row.mode || "other") as PaymentMode,
      reference: row.reference || "",
      notes: row.notes || "",
      proofUrl: row.proofUrl || "",
      source: row.source as "manual" | "lms",
      paidAt: row.paidAt ? new Date(row.paidAt).toISOString() : "",
      recordedBy: row.recordedById ? people.get(String(row.recordedById)) || "Someone" : "LMS",
      voided: Boolean(row.voidedAt),
      voidReason: row.voidReason || "",
      voidedBy: row.voidedById ? people.get(String(row.voidedById)) || "" : "",
    })),
  };
}

/**
 * Dashboard rollup over a set of clients (already RBAC- and track-scoped by the caller):
 * money collected in the given IST month, GST inside it, and the outstanding balance.
 */
export async function getPaymentRollup(clientIds: Types.ObjectId[], range: MonthRange) {
  if (clientIds.length === 0) {
    return { collected: 0, gstCollected: 0, pending: 0, pendingClients: 0, partialClients: 0 };
  }
  await dbConnect();
  const [month, perClient, contracts] = await Promise.all([
    Payment.aggregate([
      {
        $match: {
          clientId: { $in: clientIds },
          voidedAt: null,
          paidAt: { $gte: range.start, $lt: range.end },
        },
      },
      { $group: { _id: null, amount: { $sum: "$amount" }, gst: { $sum: "$gstAmount" } } },
    ]),
    Payment.aggregate([
      { $match: { clientId: { $in: clientIds }, voidedAt: null } },
      { $group: { _id: "$clientId", paid: { $sum: "$amount" } } },
    ]),
    Client.find({ _id: { $in: clientIds } }).select("salesAmount").lean(),
  ]);

  const paidBy = new Map(perClient.map((row) => [String(row._id), toPaise(row.paid)]));
  let pendingPaise = 0;
  let pendingClients = 0;
  let partialClients = 0;
  for (const client of contracts) {
    const total = toPaise(Number(client.salesAmount ?? 0));
    if (total <= 0) continue;
    const paid = paidBy.get(String(client._id)) ?? 0;
    if (paid < total) {
      pendingPaise += total - paid;
      pendingClients += 1;
      if (paid > 0) partialClients += 1;
    }
  }
  return {
    collected: fromPaise(toPaise(Number(month[0]?.amount ?? 0))),
    gstCollected: fromPaise(toPaise(Number(month[0]?.gst ?? 0))),
    pending: fromPaise(pendingPaise),
    pendingClients,
    partialClients,
  };
}
