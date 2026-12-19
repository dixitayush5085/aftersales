import assert from "node:assert/strict";
import { test } from "node:test";
import { linePricing } from "../../src/lib/inventory-math";
import { summarizePayments } from "../../src/lib/payments-math";
import { computeInvoice } from "../../src/lib/invoice-math";
import { invoicesToCsv } from "../../src/lib/invoice-csv";

test("line discount does not change the SKU unit price", () => {
  const priced = linePricing(10_000, 18, 2, 1_000);
  assert.equal(priced.gross, 200);
  assert.equal(priced.discount, 10);
  assert.equal(priced.base, 190);
  assert.equal(priced.gst, 34.2);
  assert.equal(priced.total, 224.2);
});

test("pending balance is contract minus live payments and never negative", () => {
  const partial = summarizePayments(1000, [{ amount: 400 }, { amount: 100, voidedAt: new Date() }]);
  assert.equal(partial.paid, 400);
  assert.equal(partial.pending, 600);
  assert.equal(partial.status, "partial");
  const over = summarizePayments(1000, [{ amount: 1200 }]);
  assert.equal(over.pending, 0);
  assert.equal(over.overpaid, 200);
  assert.equal(over.status, "overpaid");
});

test("zero GST invoices keep tax at zero", () => {
  const calc = computeInvoice({
    items: [{ description: "Service", sacCode: "998314", quantity: 1, rate: 1000, discount: 0 }],
    gstRate: 0,
    isInterState: false,
    roundOff: true,
  });
  assert.equal(calc.totalTax, 0);
  assert.equal(calc.grandTotal, 1000);
});

test("invoice CSV records GST treatment and balance due", () => {
  const csv = invoicesToCsv([
    {
      number: "INV/26-27/0001",
      invoiceDate: "2026-12-19",
      status: "ISSUED",
      supplyType: "B2C",
      recipientName: "Acme",
      recipientGstin: "",
      placeOfSupply: "36-Telangana",
      reverseCharge: false,
      gstRate: 0,
      gstTreatment: "No GST",
      taxable: 1000,
      cgst: 0,
      sgst: 0,
      igst: 0,
      roundOff: 0,
      total: 1000,
      amountReceived: 400,
      balanceDue: 600,
      paymentStatus: "PARTIAL",
      voidReason: "",
    },
  ]);
  assert.match(csv, /GST Treatment/);
  assert.match(csv, /No GST/);
  assert.match(csv, /Balance Due/);
  assert.match(csv, /600.00/);
  assert.match(csv, /PARTIAL/);
});
