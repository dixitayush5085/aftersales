import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { clampPeriodForRole, istMonthRange, periodFilter, type Period } from "@/lib/ist-date";
import { fromPaise, toPaise } from "@/lib/payments-math";
import { stateName } from "@/lib/gst-states";
import type { CsvInvoice } from "@/lib/invoice-csv";
import { Invoice, type InvoiceDoc } from "@/models/billing";
import { Payment } from "@/models/payment";
import { idString } from "@/lib/utils";
import type { Role } from "@/types";

export type InvoiceView = ReturnType<typeof toView>;

type Row = InvoiceDoc & { _id: Types.ObjectId };

function toView(r: Row) {
  return {
    id: idString(r._id),
    number: r.number,
    clientId: idString(r.clientId),
    paymentId: r.paymentId ? idString(r.paymentId) : null,
    saleGroupId: r.saleGroupId ? idString(r.saleGroupId) : null,
    status: r.status as "ISSUED" | "VOID",
    invoiceDate: new Date(r.invoiceDate).toISOString(),
    supplier: JSON.parse(JSON.stringify(r.supplier ?? {})) as Record<string, unknown> & {
      legalName: string;
      tradeName: string;
      gstin: string;
      addressLine1: string;
      addressLine2: string;
      city: string;
      state: string;
      stateCode: string;
      pincode: string;
      email: string;
      phone: string;
      signatoryLabel: string;
      bankDetails: { accountName: string; bankName: string; accountNumber: string; ifsc: string; upiId: string };
    },
    recipient: JSON.parse(JSON.stringify(r.recipient ?? {})) as {
      clientName: string;
      brandOrCompanyName: string;
      billingAddress: string;
      recipientGstin: string;
      placeOfSupplyState: string;
      placeOfSupplyStateCode: string;
    },
    supplyType: r.supplyType as "B2B" | "B2C",
    items: (r.items ?? []).map((i) => ({
      description: i.description ?? "",
      sacCode: i.sacCode ?? "",
      hsn: i.hsn ?? "",
      quantity: Number(i.quantity ?? 0),
      rate: Number(i.rate ?? 0),
      discount: Number(i.discount ?? 0),
      taxableValue: Number(i.taxableValue ?? 0),
      cgstAmount: Number(i.cgstAmount ?? 0),
      sgstAmount: Number(i.sgstAmount ?? 0),
      igstAmount: Number(i.igstAmount ?? 0),
      total: Number(i.total ?? 0),
    })),
    gstRate: r.gstRate,
    isInterState: r.isInterState,
    cgstRate: r.cgstRate,
    cgstAmount: r.cgstAmount,
    sgstRate: r.sgstRate,
    sgstAmount: r.sgstAmount,
    igstRate: r.igstRate,
    igstAmount: r.igstAmount,
    subTotal: r.subTotal,
    totalTax: r.totalTax,
    roundOff: r.roundOff,
    grandTotal: r.grandTotal,
    amountInWords: r.amountInWords,
    reverseCharge: Boolean(r.reverseCharge),
    notes: r.notes || "",
    voidedAt: r.voidedAt ? new Date(r.voidedAt).toISOString() : null,
    voidReason: r.voidReason || "",
    amountReceived: 0,
    balanceDue: Number(r.grandTotal ?? 0),
    paymentStatus: "UNPAID" as "UNPAID" | "PARTIAL" | "PAID",
  };
}

function applyBalance(
  view: InvoiceView,
  opts: { paymentAmount?: number | null; clientPaid: number },
) {
  if (view.status === "VOID") {
    view.amountReceived = 0;
    view.balanceDue = 0;
    view.paymentStatus = "UNPAID";
    return view;
  }
  const received =
    opts.paymentAmount != null
      ? Math.max(0, Number(opts.paymentAmount) || 0)
      : Math.min(view.grandTotal, Math.max(0, opts.clientPaid));
  view.amountReceived = Math.round(received * 100) / 100;
  view.balanceDue = Math.max(0, Math.round((view.grandTotal - view.amountReceived) * 100) / 100);
  view.paymentStatus = view.balanceDue <= 0 ? "PAID" : view.amountReceived > 0 ? "PARTIAL" : "UNPAID";
  return view;
}

async function clientPaidAmount(clientId: string) {
  const rows = await Payment.find({ clientId: new Types.ObjectId(clientId), voidedAt: null }).select("amount").lean();
  return rows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
}

/** Invoices for one client. Account Specialists only ever see the current IST month. */
export async function listClientInvoices(clientId: string, role: Role) {
  await dbConnect();
  const period = clampPeriodForRole({ kind: "all" }, role);
  const rows = await Invoice.find({ clientId: new Types.ObjectId(clientId), ...periodFilter("invoiceDate", period) })
    .sort({ invoiceDate: -1, sequence: -1 })
    .lean<Row[]>();
  const views = rows.map(toView);
  const paymentIds = rows.map((row) => row.paymentId).filter((id): id is Types.ObjectId => Boolean(id));
  const payments = paymentIds.length
    ? await Payment.find({ _id: { $in: paymentIds } }).select("amount voidedAt").lean()
    : [];
  const paymentById = new Map(payments.map((row) => [String(row._id), row]));
  const clientPaid = await clientPaidAmount(clientId);
  return views.map((view) => {
    const payment = view.paymentId ? paymentById.get(view.paymentId) : null;
    return applyBalance(view, {
      paymentAmount: payment && !payment.voidedAt ? Number(payment.amount ?? 0) : view.paymentId ? 0 : null,
      clientPaid,
    });
  });
}

/**
 * One invoice for a viewer who may already access the client (caller checks that).
 * Account Specialists are held to the current IST month, like Sales / Payments.
 */
export async function getInvoiceById(id: string, role: Role) {
  if (!Types.ObjectId.isValid(id)) return null;
  await dbConnect();
  const row = await Invoice.findById(id).lean<Row | null>();
  if (!row) return null;
  const range = istMonthRange();
  if (clampPeriodForRole({ kind: "all" }, role).kind === "month") {
    const at = new Date(row.invoiceDate).getTime();
    if (at < range.start.getTime() || at >= range.end.getTime()) return null;
  }
  const view = toView(row);
  const payment = row.paymentId ? await Payment.findById(row.paymentId).select("amount voidedAt").lean() : null;
  const clientPaid = await clientPaidAmount(String(row.clientId));
  return applyBalance(view, {
    paymentAmount: payment && !payment.voidedAt ? Number(payment.amount ?? 0) : row.paymentId ? 0 : null,
    clientPaid,
  });
}

export async function getInvoiceClientId(id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  await dbConnect();
  const row = await Invoice.findById(id).select("clientId").lean();
  return row ? idString(row.clientId) : null;
}

export type InvoiceFilters = { period: Period; status: "ISSUED" | "VOID" | "ALL" };

export function parseInvoiceStatus(raw: string | null | undefined): InvoiceFilters["status"] {
  const v = (raw || "").toUpperCase();
  return v === "VOID" ? "VOID" : v === "ALL" ? "ALL" : "ISSUED";
}

function matchFor(f: InvoiceFilters) {
  return { ...periodFilter("invoiceDate", f.period), ...(f.status === "ALL" ? {} : { status: f.status }) };
}

/** Admin monthly summary. Totals count ISSUED invoices only; the list follows the status filter. */
export async function getInvoiceSummary(f: InvoiceFilters, page = 1, pageSize = 25) {
  await dbConnect();
  const base = periodFilter("invoiceDate", f.period);
  const [byStatus, total, rows] = await Promise.all([
    Invoice.aggregate([
      { $match: base },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          taxable: { $sum: "$subTotal" },
          cgst: { $sum: "$cgstAmount" },
          sgst: { $sum: "$sgstAmount" },
          igst: { $sum: "$igstAmount" },
          gross: { $sum: "$grandTotal" },
        },
      },
    ]),
    Invoice.countDocuments(matchFor(f)),
    Invoice.find(matchFor(f))
      .sort({ invoiceDate: -1, sequence: -1 })
      .skip((Math.max(1, page) - 1) * pageSize)
      .limit(pageSize)
      .lean<Row[]>(),
  ]);
  const pick = (status: string) => byStatus.find((b) => b._id === status);
  const money = (n: unknown) => fromPaise(toPaise(Number(n ?? 0)));
  const issued = pick("ISSUED");
  return {
    totals: {
      issuedCount: Number(issued?.count ?? 0),
      voidCount: Number(pick("VOID")?.count ?? 0),
      taxable: money(issued?.taxable),
      cgst: money(issued?.cgst),
      sgst: money(issued?.sgst),
      igst: money(issued?.igst),
      gross: money(issued?.gross),
    },
    page,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    rows: rows.map(toView),
  };
}

/** Every invoice in the filter, shaped for the GSTR-1 style CSV. */
export async function listInvoicesForExport(f: InvoiceFilters): Promise<CsvInvoice[]> {
  await dbConnect();
  const rows = await Invoice.find(matchFor(f)).sort({ invoiceDate: 1, sequence: 1 }).lean<Row[]>();
  const clientIds = [...new Set(rows.map((row) => String(row.clientId)))];
  const paymentIds = rows.map((row) => row.paymentId).filter((id): id is Types.ObjectId => Boolean(id));
  const [paidRows, payments] = await Promise.all([
    clientIds.length
      ? Payment.aggregate<{ _id: Types.ObjectId; paid: number }>([
          { $match: { clientId: { $in: clientIds.map((id) => new Types.ObjectId(id)) }, voidedAt: null } },
          { $group: { _id: "$clientId", paid: { $sum: "$amount" } } },
        ])
      : Promise.resolve([]),
    paymentIds.length ? Payment.find({ _id: { $in: paymentIds } }).select("amount voidedAt").lean() : Promise.resolve([]),
  ]);
  const paidByClient = new Map(paidRows.map((row) => [String(row._id), Number(row.paid ?? 0)]));
  const paymentById = new Map(payments.map((row) => [String(row._id), row]));
  return rows.map((r) => {
    const rec = r.recipient as unknown as { clientName?: string; brandOrCompanyName?: string; recipientGstin?: string; placeOfSupplyStateCode?: string };
    const istDay = new Date(new Date(r.invoiceDate).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const code = rec.placeOfSupplyStateCode ?? "";
    const linked = r.paymentId ? paymentById.get(String(r.paymentId)) : null;
    const view = applyBalance(toView(r), {
      paymentAmount: r.paymentId ? (linked && !linked.voidedAt ? Number(linked.amount ?? 0) : 0) : null,
      clientPaid: paidByClient.get(String(r.clientId)) ?? 0,
    });
    return {
      number: r.number,
      invoiceDate: istDay,
      status: r.status,
      supplyType: r.supplyType,
      recipientName: rec.brandOrCompanyName || rec.clientName || "",
      recipientGstin: rec.recipientGstin ?? "",
      placeOfSupply: code ? `${code}-${stateName(code)}` : "",
      reverseCharge: Boolean(r.reverseCharge),
      gstRate: r.gstRate,
      gstTreatment: Number(r.gstRate) > 0 ? "GST" : "No GST",
      taxable: r.subTotal,
      cgst: r.cgstAmount,
      sgst: r.sgstAmount,
      igst: r.igstAmount,
      roundOff: r.roundOff,
      total: r.grandTotal,
      amountReceived: view.amountReceived,
      balanceDue: view.balanceDue,
      paymentStatus: view.paymentStatus,
      voidReason: r.voidReason || "",
    };
  });
}
