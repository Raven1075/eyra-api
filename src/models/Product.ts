import { Schema, model } from "mongoose";

const productSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
  brand: { type: String, trim: true, maxlength: 100 },
  category: { type: String, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 20000 },
  status: { type: String, enum: ["draft", "active", "archived"], default: "draft", index: true },
  tags: [{ type: String, trim: true, maxlength: 50 }],
  seo: {
    title: { type: String, trim: true, maxlength: 180 },
    description: { type: String, trim: true, maxlength: 320 },
    keywords: [{ type: String, trim: true, maxlength: 60 }]
  },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, versionKey: false });

productSchema.index({ workspaceId: 1, shopId: 1, slug: 1 }, { unique: true });
productSchema.index({ workspaceId: 1, status: 1, updatedAt: -1 });
productSchema.index({ workspaceId: 1, title: "text", brand: "text", tags: "text" });
export const Product = model("Product", productSchema);
