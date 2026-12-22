import { Schema, model } from "mongoose";

const productVariantSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true, index: true },
  sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  barcode: { type: String, trim: true, maxlength: 100 },
  label: { type: String, trim: true, maxlength: 120 },
  attributes: { type: Map, of: String, default: {} },
  sellingPrice: { type: Number, required: true, min: 0 },
  costPrice: { type: Number, min: 0 },
  currency: { type: String, required: true, default: "KES", uppercase: true, minlength: 3, maxlength: 3 },
  mediaAssetIds: [{ type: Schema.Types.ObjectId, ref: "MediaAsset" }],
  status: { type: String, enum: ["active", "archived"], default: "active", index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, versionKey: false });

productVariantSchema.index({ workspaceId: 1, shopId: 1, sku: 1 }, { unique: true });
productVariantSchema.index({ workspaceId: 1, productId: 1, status: 1 });
export const ProductVariant = model("ProductVariant", productVariantSchema);
