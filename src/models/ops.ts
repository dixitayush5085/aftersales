import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS, TRACKS } from "@/types";

const AssignmentSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, required: true, enum: ["primary", "platform"] },
    platform: { type: String, enum: PLATFORMS, default: null },
  },
  { timestamps: true },
);

/** One stock-in event (a delivery). Holds the shared date, notes and proof for its items. */
const InventoryLotSchema = new Schema(
  {
    /** Null for stock held by the company (admin pool), not a client. */
    clientId: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
    purchasedAt: { type: Date, required: true, default: Date.now },
    notes: { type: String, default: "" },
    proofUrl: { type: String, default: "" },
    amount: { type: Number, default: 0, min: 0 },
    createdById: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

/**
 * A SKU. Money is stored as integer paise (`basePricePaise`, excluding GST) so tax and
 * totals are computed exactly. Items are archived, never deleted, so past sales keep
 * pointing at a real record.
 */
const InventoryItemSchema = new Schema(
  {
    lotId: { type: Schema.Types.ObjectId, ref: "InventoryLot", required: true, index: true },
    /** "admin" is company stock. "client" is stock the client holds. */
    pool: { type: String, enum: ["admin", "client"], default: "client", index: true },
    /** Null when `pool` is "admin". */
    clientId: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
    /** e.g. "SKU-1001". Unique when present (older rows have none). */
    sku: { type: String, default: undefined },
    skuNumber: { type: Number, default: undefined },
    name: { type: String, required: true },
    hsn: { type: String, default: "" },
    gstRate: { type: Number, default: 0, min: 0, max: 100 },
    basePricePaise: { type: Number, default: 0, min: 0 },
    /** What the company paid, excluding GST. Visible to Admin only in the UI. */
    purchaseCostPaise: { type: Number, default: null, min: 0 },
    /** Total ever received (stock-in plus positive adjustments). */
    quantity: { type: Number, required: true, min: 0 },
    /** Units available to sell right now. Never negative. */
    remaining: { type: Number, required: true, min: 0 },
    track: { type: String, enum: TRACKS, default: "all_platforms", index: true },
    notes: { type: String, default: "" },
    receivedAt: { type: Date, default: Date.now },
    /** Last stock-in, sale or adjustment. Drives the aging filters. */
    lastMovementAt: { type: Date, default: Date.now },
    isActive: { type: Boolean, default: true, index: true },
    archivedAt: { type: Date, default: null },
    archivedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

InventoryItemSchema.index({ sku: 1 }, { unique: true, partialFilterExpression: { sku: { $type: "string" } } });
InventoryItemSchema.index({ isActive: 1, lastMovementAt: 1 });

/** Append-only stock ledger, for audit and "last movement". */
const StockMovementSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, ref: "InventoryItem", required: true, index: true },
    /** Owner of the stock that moved. Null for the company pool. */
    clientId: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
    /** Client the units were sold to, when the movement is a company-stock sale. */
    buyerClientId: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
    type: { type: String, enum: ["stock_in", "sale", "adjust", "zero_out", "archive", "restore"], required: true },
    /** Change in `remaining` (negative for sales). */
    delta: { type: Number, default: 0 },
    balanceAfter: { type: Number, default: 0 },
    refId: { type: Schema.Types.ObjectId, default: null },
    note: { type: String, default: "" },
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    at: { type: Date, default: Date.now },
  },
  { timestamps: false },
);

/** Named atomic counters (SKU serials). */
const CounterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, required: true } });

const SaleLogSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    /** User this seller reports to, copied at sale time. */
    managerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** Shared by every line saved from one "Add more" entry. */
    saleGroupId: { type: Schema.Types.ObjectId, default: null, index: true },
    amount: { type: Number, required: true, min: 0 },
    units: { type: Number, default: 0, min: 0 },
    itemId: { type: Schema.Types.ObjectId, ref: "InventoryItem", default: null },
    /**
     * "admin_stock": sold from company inventory (does not create client stock).
     * "client_stock": deducted from that client's own SKU, or a manual log.
     */
    source: { type: String, enum: ["admin_stock", "client_stock"], default: "client_stock" },
    /** Optional SKU or lot reference. */
    sku: { type: String, default: "" },
    hsn: { type: String, default: "" },
    /** "included" applies GST. "none" is a non-GST line. */
    gstTreatment: { type: String, enum: ["included", "none"], default: "included" },
    taxableAmount: { type: Number, default: null },
    gstAmount: { type: Number, default: null },
    voidedAt: { type: Date, default: null },
    voidedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** Price snapshot when sold from stock, so later price edits never rewrite history. */
    unitBasePricePaise: { type: Number, default: null },
    /** Catalog / SKU base unit price at sale time. Discounts never write back to inventory. */
    catalogUnitBasePaise: { type: Number, default: null },
    /** Line discount in rupees, applied before GST. */
    discountAmount: { type: Number, default: 0, min: 0 },
    gstRate: { type: Number, default: null },
    proofUrl: { type: String, default: "" },
    soldAt: { type: Date, required: true, default: Date.now },
    notes: { type: String, default: "" },
  },
  { timestamps: true },
);

SaleLogSchema.index({ userId: 1, soldAt: -1 });

const TargetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    year: { type: Number, required: true },
    month: { type: Number, required: true, min: 1, max: 12 },
    amount: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

TargetSchema.index({ userId: 1, year: 1, month: 1 }, { unique: true });

const WebhookEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true },
    event: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ["processing", "processed", "failed"],
      default: "processing",
    },
    error: { type: String, default: "" },
  },
  { timestamps: true },
);

const AuditLogSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

AuditLogSchema.index({ createdAt: -1 });

export type AssignmentDoc = InferSchemaType<typeof AssignmentSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const Assignment: Model<AssignmentDoc> =
  (mongoose.models.Assignment as Model<AssignmentDoc>) ||
  mongoose.model<AssignmentDoc>("Assignment", AssignmentSchema);

export const InventoryLot =
  mongoose.models.InventoryLot ||
  mongoose.model("InventoryLot", InventoryLotSchema);

export const InventoryItem =
  mongoose.models.InventoryItem ||
  mongoose.model("InventoryItem", InventoryItemSchema);

export const StockMovement =
  mongoose.models.StockMovement ||
  mongoose.model("StockMovement", StockMovementSchema);

export const Counter =
  mongoose.models.Counter || mongoose.model("Counter", CounterSchema);

export const SaleLog =
  mongoose.models.SaleLog || mongoose.model("SaleLog", SaleLogSchema);

export const Target =
  mongoose.models.Target || mongoose.model("Target", TargetSchema);

export const WebhookEvent =
  mongoose.models.WebhookEvent ||
  mongoose.model("WebhookEvent", WebhookEventSchema);

export const AuditLog =
  mongoose.models.AuditLog || mongoose.model("AuditLog", AuditLogSchema);
