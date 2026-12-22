import { Schema, model } from "mongoose";

const paymentSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
  provider: { type: String, enum: ["mpesa", "paystack", "manual", "cash_on_delivery"], required: true },
  providerReference: { type: String, trim: true, maxlength: 180 },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, default: "KES" },
  status: { type: String, enum: ["initiated", "pending", "successful", "failed", "refunded"], required: true, default: "pending", index: true },
  confirmedAt: Date,
  failureReason: { type: String, maxlength: 500 },
  rawProviderEvent: { type: Schema.Types.Mixed }
}, { timestamps: true, versionKey: false });

paymentSchema.index({ workspaceId: 1, provider: 1, providerReference: 1 }, { unique: true, sparse: true });
paymentSchema.index({ workspaceId: 1, orderId: 1, createdAt: -1 });
export const Payment = model("Payment", paymentSchema);

const paymentEventSchema = new Schema({
  provider: { type: String, required: true },
  eventId: { type: String, required: true },
  receivedAt: { type: Date, default: Date.now }
}, { versionKey: false });
paymentEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
export const PaymentEvent = model("PaymentEvent", paymentEventSchema);
