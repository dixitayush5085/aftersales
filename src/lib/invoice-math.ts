import { fromPaise, toPaise } from "@/lib/payments-math";
import { amountInWords } from "@/lib/amount-words";

export type InvoiceLineInput = {
  description: string;
  sacCode: string;
  /** Goods code. Services keep using sacCode. */
  hsn?: string;
  quantity: number;
  /** Unit price in rupees, excluding GST. */
  rate: number;
  /** Discount in rupees on the whole line. */
  discount: number;
};

export type InvoiceLine = InvoiceLineInput & {
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  total: number;
};

/**
 * All maths in integer paise. Tax is computed per line (so the table adds up) and summed.
 * Intra-state: CGST = SGST = half the rate each. Inter-state: IGST = the full rate.
 * The grand total is rounded to the nearest rupee when `roundOff` is on; the difference is shown.
 */
export function computeInvoice(input: {
  items: InvoiceLineInput[];
  gstRate: number;
  isInterState: boolean;
  roundOff?: boolean;
}) {
  const rate = Number.isFinite(input.gstRate) ? Math.max(0, input.gstRate) : 0;
  let taxablePaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;

  const lines: InvoiceLine[] = input.items.map((item) => {
    const gross = Math.round(toPaise(item.rate) * (Number(item.quantity) || 0));
    const taxable = Math.max(0, gross - toPaise(item.discount));
    const igst = input.isInterState ? Math.round((taxable * rate) / 100) : 0;
    const cgst = input.isInterState ? 0 : Math.round((taxable * rate) / 200);
    const sgst = cgst;
    taxablePaise += taxable;
    cgstPaise += cgst;
    sgstPaise += sgst;
    igstPaise += igst;
    return {
      ...item,
      taxableValue: fromPaise(taxable),
      cgstAmount: fromPaise(cgst),
      sgstAmount: fromPaise(sgst),
      igstAmount: fromPaise(igst),
      total: fromPaise(taxable + cgst + sgst + igst),
    };
  });

  const taxPaise = cgstPaise + sgstPaise + igstPaise;
  const beforeRound = taxablePaise + taxPaise;
  const grandPaise = input.roundOff === false ? beforeRound : Math.round(beforeRound / 100) * 100;

  return {
    lines,
    gstRate: rate,
    isInterState: input.isInterState,
    cgstRate: input.isInterState ? 0 : rate / 2,
    sgstRate: input.isInterState ? 0 : rate / 2,
    igstRate: input.isInterState ? rate : 0,
    subTotal: fromPaise(taxablePaise),
    cgstAmount: fromPaise(cgstPaise),
    sgstAmount: fromPaise(sgstPaise),
    igstAmount: fromPaise(igstPaise),
    totalTax: fromPaise(taxPaise),
    roundOff: fromPaise(grandPaise - beforeRound),
    grandTotal: fromPaise(grandPaise),
    grandTotalPaise: grandPaise,
    amountInWords: amountInWords(grandPaise),
  };
}

/** Financial year label for an instant, in IST: Apr 2026 - Mar 2027 -> "26-27". */
export function financialYearLabel(date: Date = new Date()) {
  const shifted = new Date(date.getTime() + 5.5 * 3_600_000);
  const year = shifted.getUTCFullYear();
  const start = shifted.getUTCMonth() >= 3 ? year : year - 1;
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return `${yy(start)}-${yy(start + 1)}`;
}

export const DEFAULT_INVOICE_PREFIX = "INV/{FY}/";

/** Resolve `{FY}` in a prefix, e.g. "INV/{FY}/" -> "INV/26-27/". */
export function resolveInvoicePrefix(prefix: string | null | undefined, date: Date = new Date()) {
  return (prefix || DEFAULT_INVOICE_PREFIX).replace(/\{FY\}/g, financialYearLabel(date));
}

/** GST Rule 46: at most 16 characters, letters / digits / "/" / "-" only. */
export function invoiceNumberError(number: string) {
  if (number.length > 16) return `Invoice number "${number}" is longer than 16 characters`;
  if (!/^[A-Za-z0-9/-]+$/.test(number)) return "Invoice number may only contain letters, digits, '/' and '-'";
  return null;
}
