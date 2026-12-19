"use server";

import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { logClientActivity } from "@/lib/activity";
import { canSeeColumn } from "@/lib/columns";
import { billingConfigError, getBillingSettings, parseBillingInput } from "@/lib/billing";
import { gstinError, normalizeGstin, stateName } from "@/lib/gst-states";
import { computeInvoice, financialYearLabel, invoiceNumberError, resolveInvoicePrefix } from "@/lib/invoice-math";
import { assertCanAccessClient, requireUser } from "@/lib/rbac";
import { Client } from "@/models/client";
import { Payment } from "@/models/payment";
import { Counter, SaleLog } from "@/models/ops";
import { BillingSettings, Invoice } from "@/models/billing";
import { GST_RATE_OPTIONS } from "@/types";

export type IssueInvoiceInput = {
  paymentId?: string | null;
  saleGroupId?: string | null;
  recipient: {
    clientName: string;
    brandOrCompanyName?: string;
    billingAddress?: string;
    recipientGstin?: string;
    placeOfSupplyStateCode: string;
  };
  items: { description: string; sacCode: string; quantity: number; rate: number; discount?: number }[];
  gstRate: number;
  notes?: string;
};

/** Only Admin and Manager issue / void; Account Specialists can only view (see queries/invoices). */
async function requireInvoicer() {
  const user = await requireUser();
  if (user.role !== "ADMIN" && user.role !== "MANAGER") throw new Error("Only Admin or Manager can issue invoices");
  return user;
}

function refresh(clientId: string) {
  revalidatePath(`/clients/${clientId}`, "layout");
  revalidatePath("/invoices");
}

export async function saveBillingSettings(input: Record<string, unknown>) {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("Only Admin can edit billing settings");
  await dbConnect();
  const parsed = parseBillingInput(input);
  await BillingSettings.updateOne(
    { _id: "billing" },
    { $set: { ...parsed, updatedById: new Types.ObjectId(user.id) } },
    { upsert: true },
  );
  revalidatePath("/admin/billing");
  return { configError: billingConfigError(parsed) };
}

/** Next consecutive number for the financial year. Atomic: one `$inc` per issued invoice. */
async function allocateNumber(prefixTemplate: string, at: Date) {
  const fy = financialYearLabel(at);
  const counterId = `invoice:${fy}`;
  let counter = null;
  for (let attempt = 0; attempt < 3 && !counter; attempt += 1) {
    try {
      counter = await Counter.findOneAndUpdate({ _id: counterId }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  const seq = Number(counter?.seq);
  if (!Number.isInteger(seq)) throw new Error("Could not allocate an invoice number");
  const number = `${resolveInvoicePrefix(prefixTemplate, at)}${String(seq).padStart(4, "0")}`;
  const problem = invoiceNumberError(number);
  if (problem) {
    await Counter.updateOne({ _id: counterId, seq }, { $inc: { seq: -1 } });
    throw new Error(problem);
  }
  return { number, seq, fy, counterId };
}

export async function issueInvoice(clientId: string, input: IssueInvoiceInput) {
  const user = await requireInvoicer();
  await assertCanAccessClient(user, clientId);
  if (!(await canSeeColumn(user.role, "planAmount"))) throw new Error("Forbidden");
  await dbConnect();

  const { settings, configError } = await getBillingSettings();
  if (configError) {
    throw new Error(user.role === "ADMIN" ? `${configError}. Complete Admin > Billing first.` : `${configError}. Ask an Admin to complete Billing settings.`);
  }

  const client = await Client.findById(clientId).select("lifecycleStatus").lean();
  if (!client || client.lifecycleStatus !== "active") throw new Error("Client not found");

  // --- recipient
  const name = (input.recipient?.clientName || "").trim();
  if (!name) throw new Error("Client name is required");
  const brand = (input.recipient?.brandOrCompanyName || "").trim();
  const address = (input.recipient?.billingAddress || "").trim();
  if (!address) throw new Error("Billing address is required");
  const gstin = normalizeGstin(input.recipient?.recipientGstin);
  if (gstin) {
    const err = gstinError(gstin);
    if (err) throw new Error(`Recipient ${err}`);
  }
  const posCode = (input.recipient?.placeOfSupplyStateCode || "").trim();
  const posName = stateName(posCode);
  if (!posName) throw new Error("Choose the place of supply");
  if ([name, brand, address].some((v) => v.length > 300)) throw new Error("Name or address is too long");

  // --- lines + tax
  const gstRate = Number(input.gstRate);
  if (!(GST_RATE_OPTIONS as readonly number[]).includes(gstRate)) throw new Error("Choose a GST rate of 0, 5, 12, 18 or 28%");
  const items = (input.items ?? []).slice(0, 20).map((i) => ({
    description: String(i.description ?? "").trim(),
    sacCode: String(i.sacCode ?? "").trim(),
    quantity: Number(i.quantity),
    rate: Number(i.rate),
    discount: Number(i.discount ?? 0) || 0,
  }));
  if (items.length === 0) throw new Error("Add at least one line item");
  for (const [n, i] of items.entries()) {
    const at = `Line ${n + 1}`;
    if (!i.description || i.description.length > 300) throw new Error(`${at}: description is required (max 300 characters)`);
    if (!/^\d{4,8}$/.test(i.sacCode)) throw new Error(`${at}: SAC must be 4 to 8 digits`);
    if (!Number.isFinite(i.quantity) || i.quantity <= 0) throw new Error(`${at}: quantity must be more than zero`);
    if (!Number.isFinite(i.rate) || i.rate < 0) throw new Error(`${at}: rate cannot be negative`);
    if (i.discount < 0 || i.discount > i.rate * i.quantity + 0.001) throw new Error(`${at}: discount cannot exceed the line amount`);
  }
  const isInterState = settings.stateCode !== posCode;
  const calc = computeInvoice({ items, gstRate, isInterState, roundOff: true });
  if (calc.grandTotal <= 0) throw new Error("Invoice total must be more than zero");

  // --- payment link
  let paymentId: Types.ObjectId | null = null;
  if (input.paymentId) {
    if (!Types.ObjectId.isValid(input.paymentId)) throw new Error("Payment not found");
    const payment = await Payment.findOne({ _id: input.paymentId, clientId }).select("voidedAt").lean();
    if (!payment) throw new Error("Payment not found");
    if (payment.voidedAt) throw new Error("A voided payment cannot be invoiced");
    paymentId = new Types.ObjectId(input.paymentId);
    if (await Invoice.exists({ paymentId, status: "ISSUED" })) throw new Error("This payment already has an active invoice. Void it first to issue a new one");
  }

  let saleGroupId: Types.ObjectId | null = null;
  if (input.saleGroupId) {
    if (!Types.ObjectId.isValid(input.saleGroupId)) throw new Error("Sale not found");
    const sale = await SaleLog.findOne({
      clientId,
      voidedAt: null,
      $or: [{ saleGroupId: input.saleGroupId }, { _id: input.saleGroupId }],
    })
      .select("_id saleGroupId")
      .lean();
    if (!sale) throw new Error("Sale not found");
    saleGroupId = new Types.ObjectId(String(sale.saleGroupId || sale._id));
    if (await Invoice.exists({ saleGroupId, status: "ISSUED" })) throw new Error("This sale already has an active invoice. Void it first to issue a new one");
  }

  const now = new Date();
  const alloc = await allocateNumber(settings.invoicePrefix, now);
  const { bankDetails, ...supplierRest } = settings;
  let invoice;
  try {
    invoice = await Invoice.create({
      number: alloc.number,
      financialYear: alloc.fy,
      sequence: alloc.seq,
      clientId,
      paymentId,
      saleGroupId,
      status: "ISSUED",
      invoiceDate: now,
      supplier: { ...supplierRest, bankDetails },
      recipient: {
        clientName: name,
        brandOrCompanyName: brand,
        billingAddress: address,
        recipientGstin: gstin,
        placeOfSupplyState: posName,
        placeOfSupplyStateCode: posCode,
      },
      supplyType: gstin ? "B2B" : "B2C",
      items: calc.lines,
      gstRate,
      isInterState,
      cgstRate: calc.cgstRate,
      cgstAmount: calc.cgstAmount,
      sgstRate: calc.sgstRate,
      sgstAmount: calc.sgstAmount,
      igstRate: calc.igstRate,
      igstAmount: calc.igstAmount,
      subTotal: calc.subTotal,
      totalTax: calc.totalTax,
      roundOff: calc.roundOff,
      grandTotal: calc.grandTotal,
      amountInWords: calc.amountInWords,
      reverseCharge: false,
      notes: (input.notes || "").trim().slice(0, 500),
      createdById: user.id,
    });
  } catch (error) {
    // Give the number back (only if nobody took the next one) so the series stays consecutive.
    await Counter.updateOne({ _id: alloc.counterId, seq: alloc.seq }, { $inc: { seq: -1 } });
    if ((error as { code?: number }).code === 11000) throw new Error("This payment or sale already has an active invoice");
    throw error;
  }

  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "invoice",
    message: `Issued GST invoice ${alloc.number} for ₹${calc.grandTotal.toLocaleString("en-IN")}`,
    meta: { invoiceId: String(invoice._id) },
  });
  refresh(clientId);
  return { id: String(invoice._id), number: alloc.number };
}

/** The number stays reserved and visible as VOID; it is never reused. */
export async function voidInvoice(invoiceId: string, reason: string) {
  const user = await requireInvoicer();
  await dbConnect();
  if (!Types.ObjectId.isValid(invoiceId)) throw new Error("Invoice not found");
  const invoice = await Invoice.findById(invoiceId).select("clientId number status").lean();
  if (!invoice) throw new Error("Invoice not found");
  const clientId = String(invoice.clientId);
  await assertCanAccessClient(user, clientId);
  const why = (reason || "").trim();
  if (!why) throw new Error("Give a reason");
  if (why.length > 300) throw new Error("Reason is too long");
  const res = await Invoice.updateOne(
    { _id: invoiceId, status: "ISSUED" },
    { $set: { status: "VOID", voidedAt: new Date(), voidedById: new Types.ObjectId(user.id), voidReason: why } },
  );
  if (res.modifiedCount === 0) return;
  await logClientActivity({ clientId, actorId: user.id, kind: "invoice", message: `Voided invoice ${invoice.number}: ${why}` });
  refresh(clientId);
}
