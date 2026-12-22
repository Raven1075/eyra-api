import { Schema, model } from "mongoose";

const inventoryBalanceSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop" },
  variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true },
  quantityOnHand: { type: Number, required: true, min: 0, default: 0 },
  quantityReserved: { type: Number, required: true, min: 0, default: 0 },
  reorderLevel: { type: Number, min: 0, default: 0 }
}, { timestamps: true, versionKey: false });

inventoryBalanceSchema.index({ workspaceId: 1, shopId: 1, variantId: 1 }, { unique: true });
inventoryBalanceSchema.virtual("quantityAvailable").get(function () {
  return this.quantityOnHand - this.quantityReserved;
});
export const InventoryBalance = model("InventoryBalance", inventoryBalanceSchema);
