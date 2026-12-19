"use server";

import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { logClientActivity } from "@/lib/activity";
import { canSeeColumn } from "@/lib/columns";
import { istDateToInstant } from "@/lib/ist-date";
import { requireClientProof } from "@/lib/proof";
import { round2, splitGross, summarizePayments, toPaise, validGstRate } from "@/lib/payments-math";
import { assertCanAccessClient, requireUser, type SessionUser } from "@/lib/rbac";
import { Client } from "@/models/client";
import { Payment } from "@/models/payment";
import { GST_TREATMENTS, PAYMENT_MODES, type GstTreatment, type PaymentMode } from "@/types";

/** Amounts are gated by the same column switch as the plan amount. */
async function assertCanUsePayments(user: SessionUser) {
  if (!(await canSeeColumn(user.role, "planAmount"))) throw new Error("Forbidden");
}

function refresh(clientId: string) {
  revalidatePath(`/clients/${clientId}`, "layout");
  revalidatePath("/");
}

export async function recordPayment(
  clientId: string,
  data: {
    amount: number;
    /** IST calendar date, "YYYY-MM-DD". */
    paidOn: string;
    mode: PaymentMode;
    gstTreatment: GstTreatment;
    gstRate?: number | null;
    reference?: string;
    notes?: string;
    proofUrl?: string;
  },
) {
  const user = await requireUser();
  // Access check includes role scope and track scope (clientMatchFor).
  await assertCanAccessClient(user, clientId);
  await assertCanUsePayments(user);
  await dbConnect();

  const amount = round2(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter the amount received");
  if (!(PAYMENT_MODES as readonly string[]).includes(data.mode)) throw new Error("Choose a payment mode");
  if (!(GST_TREATMENTS as readonly string[]).includes(data.gstTreatment)) throw new Error("Invalid GST option");

  const paidAt = istDateToInstant(data.paidOn);
  if (!paidAt) throw new Error("Enter a valid payment date");
  if (paidAt.getTime() > Date.now() + 60_000) throw new Error("Payment date cannot be in the future");
  const proofUrl = requireClientProof(clientId, data.proofUrl);

  const client = await Client.findById(clientId).select("salesAmount gstRate lifecycleStatus").lean();
  if (!client || client.lifecycleStatus !== "active") throw new Error("Client not found");

  const rate =
    data.gstTreatment === "included"
      ? validGstRate(data.gstRate) ? data.gstRate : validGstRate(client.gstRate) ? client.gstRate : null
      : 0;
  if (data.gstTreatment === "included" && rate === null) throw new Error("Enter the GST rate");
  const split = splitGross(amount, data.gstTreatment, rate);

  // Block accidental overpayment. Only enforceable when a contract amount exists.
  const total = Number(client.salesAmount ?? 0);
  if (total > 0) {
    const existing = await Payment.find({ clientId: new Types.ObjectId(clientId), voidedAt: null })
      .select("amount")
      .lean();
    const pending = summarizePayments(total, existing).pending;
    if (toPaise(amount) > toPaise(pending)) {
      throw new Error(`That is more than the pending balance (₹${pending.toLocaleString("en-IN")})`);
    }
  }

  await Payment.create({
    clientId,
    amount,
    paidAt,
    mode: data.mode,
    reference: (data.reference || "").trim(),
    notes: (data.notes || "").trim(),
    proofUrl,
    gstTreatment: data.gstTreatment,
    gstRate: split.rate,
    taxableAmount: split.taxable,
    gstAmount: split.gst,
    source: "manual",
    recordedById: user.id,
  });

  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "payment",
    message: `Recorded payment ₹${amount.toLocaleString("en-IN")}${
      split.gst > 0 ? ` (incl. GST ₹${split.gst.toLocaleString("en-IN")})` : ""
    }`,
  });
  refresh(clientId);
}

/** Admin or Manager only. The entry stays on record but drops out of all totals. */
export async function voidPayment(paymentId: string, reason: string) {
  const user = await requireUser();
  if (user.role === "ACCOUNT_SPECIALIST") throw new Error("Forbidden");
  await dbConnect();
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new Error("Payment not found");
  const clientId = String(payment.clientId);
  await assertCanAccessClient(user, clientId);
  await assertCanUsePayments(user);
  if (payment.voidedAt) return;
  const why = reason.trim();
  if (!why) throw new Error("Give a reason");

  payment.voidedAt = new Date();
  payment.voidedById = new Types.ObjectId(user.id);
  payment.voidReason = why;
  await payment.save();

  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "payment",
    message: `Voided payment ₹${Number(payment.amount).toLocaleString("en-IN")}: ${why}`,
  });
  refresh(clientId);
}
