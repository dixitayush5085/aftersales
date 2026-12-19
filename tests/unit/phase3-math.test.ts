import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lineDiscountPaise, linePricing, lockedCatalogUnitPaise } from "../../src/lib/inventory-math";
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

test("specialists cannot override a SKU catalog unit price", () => {
  assert.equal(lockedCatalogUnitPaise(4500, 45, "ACCOUNT_SPECIALIST"), 4500);
  assert.throws(() => lockedCatalogUnitPaise(4500, 1, "ACCOUNT_SPECIALIST"), /locked to the catalog price/);
  assert.equal(lockedCatalogUnitPaise(4500, 1, "ADMIN"), 4500);
  assert.equal(lockedCatalogUnitPaise(4500, 99, "MANAGER"), 4500);
});

test("line discount amount and percent stay within the line subtotal", () => {
  assert.equal(lineDiscountPaise(9_000, 10, "amount"), 1_000);
  assert.equal(lineDiscountPaise(9_000, 10, "percent"), 900);
  assert.throws(() => lineDiscountPaise(9_000, 91, "amount"), /cannot exceed/);
  assert.throws(() => lineDiscountPaise(9_000, -1, "amount"), /cannot be negative/);
  const priced = linePricing(4500, 12, 2, lineDiscountPaise(9_000, 10, "amount"));
  assert.equal(priced.base, 80);
  assert.equal(priced.discount, 10);
});

test("sale form locks SKU unit price for specialists and keeps discount entry", () => {
  const src = readFileSync("src/components/client-sales.tsx", "utf8");
  assert.match(src, /readOnly=\{Boolean\(row\.item\)\}/);
  assert.match(src, /disabled=\{Boolean\(row\.item\) && role === "ACCOUNT_SPECIALIST"\}/);
  assert.match(src, /unitPrice: row\.item\.basePrice/);
  assert.match(src, /discountMode/);
  assert.match(src, /lineDiscountPaise/);
});

test("command palette hint adapts to macOS and other platforms", () => {
  const src = readFileSync("src/components/app-shell.tsx", "utf8");
  assert.match(src, /shortcutHint/);
  assert.match(src, /useSyncExternalStore/);
  assert.match(src, /⌘K/);
  assert.match(src, /Ctrl\+K/);
  assert.doesNotMatch(src, />⌘K</);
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
