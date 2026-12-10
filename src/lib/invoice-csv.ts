/** Spreadsheet formula guard + RFC 4180 quoting. */
function cell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export type CsvInvoice = {
  number: string;
  invoiceDate: string;
  status: string;
  supplyType: string;
  recipientName: string;
  recipientGstin: string;
  placeOfSupply: string;
  reverseCharge: boolean;
  gstRate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  total: number;
  voidReason: string;
};

/** Column order follows GSTR-1 table 4/7 reconciliation needs (B2B / B2C). */
export const INVOICE_CSV_HEADERS = [
  "Invoice Number",
  "Invoice Date",
  "Status",
  "Supply Type",
  "Customer Name",
  "Customer GSTIN",
  "Place of Supply",
  "Reverse Charge",
  "GST Rate %",
  "Taxable Value",
  "CGST",
  "SGST",
  "IGST",
  "Round Off",
  "Invoice Value",
  "Void Reason",
];

export function invoicesToCsv(rows: CsvInvoice[]) {
  const lines = [INVOICE_CSV_HEADERS.map(cell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.number,
        r.invoiceDate,
        r.status,
        r.supplyType,
        r.recipientName,
        r.recipientGstin,
        r.placeOfSupply,
        r.reverseCharge ? "Y" : "N",
        r.gstRate,
        r.taxable.toFixed(2),
        r.cgst.toFixed(2),
        r.sgst.toFixed(2),
        r.igst.toFixed(2),
        r.roundOff.toFixed(2),
        r.total.toFixed(2),
        r.voidReason,
      ]
        .map(cell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
