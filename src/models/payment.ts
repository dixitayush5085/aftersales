import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { GST_TREATMENTS, PAYMENT_MODES } from "@/types";

/**
 * One money-in entry from a client (full payment, half, or an installment).
 * Amounts are GST-inclusive "amount received". `taxableAmount` + `gstAmount` = `amount`.
 * Entries are never deleted; a mistake is voided and drops out of every total.
 */
const PaymentSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    amount: { type: Number, required: true, min: 0.01 },
    /** When the money arrived. Stored as an instant; shown and bucketed in IST. */
    paidAt: { type: Date, required: true, default: Date.now },
    mode: { type: String, enum: PAYMENT_MODES, default: "other" },
    /** Transaction ID: bank UTR, UPI ref, cheque number, or cash receipt number. */
    reference: { type: String, default: "" },
    notes: { type: String, default: "" },
    proofUrl: { type: String, default: "" },
    gstTreatment: { type: String, enum: GST_TREATMENTS, default: "none" },
    gstRate: { type: Number, default: 0, min: 0, max: 100 },
    taxableAmount: { type: Number, required: true, min: 0 },
    gstAmount: { type: Number, default: 0, min: 0 },
    source: { type: String, enum: ["manual", "lms"], default: "manual" },
    recordedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
    voidedAt: { type: Date, default: null },
    voidedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
    voidReason: { type: String, default: "" },
  },
  { timestamps: true },
);

PaymentSchema.index({ clientId: 1, paidAt: -1 });
PaymentSchema.index({ paidAt: -1 });
// An LMS conversion can create at most one opening payment per client, even on webhook replays.
PaymentSchema.index(
  { clientId: 1, source: 1 },
  { unique: true, partialFilterExpression: { source: "lms" } },
);

export type PaymentDoc = InferSchemaType<typeof PaymentSchema> & { _id: mongoose.Types.ObjectId };

export const Payment: Model<PaymentDoc> =
  (mongoose.models.Payment as Model<PaymentDoc>) ||
  mongoose.model<PaymentDoc>("Payment", PaymentSchema);
