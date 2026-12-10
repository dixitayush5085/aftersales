import { dbConnect } from "@/lib/db";
import { gstinError, normalizeGstin, stateCodeFromName, stateName } from "@/lib/gst-states";
import { DEFAULT_INVOICE_PREFIX, invoiceNumberError, resolveInvoicePrefix } from "@/lib/invoice-math";
import { BillingSettings } from "@/models/billing";

export type BillingView = {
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
  defaultSacCode: string;
  invoicePrefix: string;
  bankDetails: { accountName: string; bankName: string; accountNumber: string; ifsc: string; upiId: string };
  signatoryLabel: string;
};

/** Shown when Admin has not filled Billing yet, so invoices can still be previewed. Not issuable. */
export const BILLING_FALLBACK: BillingView = {
  legalName: "Your Company Legal Name",
  tradeName: "",
  gstin: "",
  addressLine1: "Registered office address",
  addressLine2: "",
  city: "Hyderabad",
  state: "Telangana",
  stateCode: "36",
  pincode: "",
  email: "",
  phone: "",
  defaultSacCode: "998314",
  invoicePrefix: DEFAULT_INVOICE_PREFIX,
  bankDetails: { accountName: "", bankName: "", accountNumber: "", ifsc: "", upiId: "" },
  signatoryLabel: "Authorized Signatory",
};

const s = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);

export async function getBillingSettings(): Promise<{ settings: BillingView; saved: boolean; configError: string | null }> {
  await dbConnect();
  const row = await BillingSettings.findById("billing").lean();
  if (!row) return { settings: BILLING_FALLBACK, saved: false, configError: "Billing settings are not set up yet" };
  const f = BILLING_FALLBACK;
  const bank = (row.bankDetails ?? {}) as Partial<BillingView["bankDetails"]>;
  const settings: BillingView = {
    legalName: s(row.legalName),
    tradeName: s(row.tradeName),
    gstin: s(row.gstin),
    addressLine1: s(row.addressLine1),
    addressLine2: s(row.addressLine2),
    city: s(row.city),
    state: s(row.state),
    stateCode: s(row.stateCode),
    pincode: s(row.pincode),
    email: s(row.email),
    phone: s(row.phone),
    defaultSacCode: s(row.defaultSacCode, f.defaultSacCode) || f.defaultSacCode,
    invoicePrefix: s(row.invoicePrefix, f.invoicePrefix) || f.invoicePrefix,
    bankDetails: {
      accountName: s(bank.accountName),
      bankName: s(bank.bankName),
      accountNumber: s(bank.accountNumber),
      ifsc: s(bank.ifsc),
      upiId: s(bank.upiId),
    },
    signatoryLabel: s(row.signatoryLabel, f.signatoryLabel) || f.signatoryLabel,
  };
  return { settings, saved: true, configError: billingConfigError(settings) };
}

/** Why invoices cannot be issued yet, or null when the supplier details are complete. */
export function billingConfigError(b: BillingView): string | null {
  if (!b.legalName.trim()) return "Legal name is required in Billing settings";
  const g = gstinError(b.gstin);
  if (g) return `Supplier ${g}`;
  if (!b.addressLine1.trim()) return "Supplier address is required in Billing settings";
  if (!/^\d{2}$/.test(b.stateCode) || !stateName(b.stateCode)) return "Supplier state code is required in Billing settings";
  if (normalizeGstin(b.gstin).slice(0, 2) !== b.stateCode) return "Supplier GSTIN state code does not match the state code";
  return null;
}

/** Validate and normalise the Billing form. Throws a readable Error. */
export function parseBillingInput(input: Record<string, unknown>): BillingView {
  const t = (key: string, max = 200) => {
    const v = String(input[key] ?? "").trim();
    if (v.length > max) throw new Error(`${key} is too long`);
    return v;
  };
  const bank = (input.bankDetails ?? {}) as Record<string, unknown>;
  const b = (key: string, max = 80) => {
    const v = String(bank[key] ?? "").trim();
    if (v.length > max) throw new Error(`Bank ${key} is too long`);
    return v;
  };
  const gstin = normalizeGstin(String(input.gstin ?? ""));
  if (gstin) {
    const err = gstinError(gstin);
    if (err) throw new Error(err);
  }
  let stateCode = t("stateCode", 2);
  const state = t("state", 60);
  if (!stateCode) stateCode = stateCodeFromName(state) || (gstin ? gstin.slice(0, 2) : "");
  if (stateCode && !stateName(stateCode)) throw new Error("State code must be a valid 2-digit GST state code (e.g. 36, 09, 27)");
  if (gstin && stateCode && gstin.slice(0, 2) !== stateCode) throw new Error("GSTIN starts with a different state code than the one selected");
  const sac = t("defaultSacCode", 8) || "998314";
  if (!/^\d{4,8}$/.test(sac)) throw new Error("SAC code must be 4 to 8 digits");
  const prefix = t("invoicePrefix", 20) || DEFAULT_INVOICE_PREFIX;
  // Worst case: prefix + 4-digit serial must stay within the 16 characters Rule 46 allows.
  const sample = `${resolveInvoicePrefix(prefix)}0001`;
  const numberErr = invoiceNumberError(sample);
  if (numberErr) throw new Error(`Invoice prefix: ${numberErr}`);
  const ifsc = b("ifsc", 11).toUpperCase();
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new Error("IFSC looks invalid (e.g. HDFC0001234)");
  const pincode = t("pincode", 6);
  if (pincode && !/^\d{6}$/.test(pincode)) throw new Error("Pincode must be 6 digits");
  const email = t("email", 120);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new Error("Email looks invalid");
  return {
    legalName: t("legalName"),
    tradeName: t("tradeName"),
    gstin,
    addressLine1: t("addressLine1", 200),
    addressLine2: t("addressLine2", 200),
    city: t("city", 80),
    state: stateName(stateCode) || state,
    stateCode,
    pincode,
    email,
    phone: t("phone", 20),
    defaultSacCode: sac,
    invoicePrefix: prefix,
    bankDetails: { accountName: b("accountName"), bankName: b("bankName"), accountNumber: b("accountNumber", 24), ifsc, upiId: b("upiId") },
    signatoryLabel: t("signatoryLabel", 60) || "Authorized Signatory",
  };
}
