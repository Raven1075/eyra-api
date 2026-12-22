import { Schema, model } from "mongoose";

const inventoryTransactionSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop" },
  variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true, index: true },
  type: { type: String, enum: ["received", "sale", "return", "damaged", "adjustment", "reservation", "release"], required: true },
  quantityChange: { type: Number, required: true },
  quantityAfter: { type: Number, required: true, min: 0 },
  reason: { type: String, trim: true, maxlength: 500 },
  reference: { type: String, trim: true, maxlength: 120 },
  performedBy: { type: Schema.Types.ObjectId, ref: "User" },
  actor: { type: String, enum: ["user", "provider", "system"], default: "user" }
}, { timestamps: true, versionKey: false });

inventoryTransactionSchema.index({ workspaceId: 1, createdAt: -1 });
inventoryTransactionSchema.index({ workspaceId: 1, variantId: 1, createdAt: -1 });
export const InventoryTransaction = model("InventoryTransaction", inventoryTransactionSchema);
