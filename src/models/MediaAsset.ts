import { Schema, model } from "mongoose";

const mediaAssetSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop" },
  storageKey: { type: String, required: true, unique: true },
  originalName: { type: String, required: true, maxlength: 240 },
  mimeType: { type: String, required: true, enum: ["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm"] },
  sizeBytes: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ["pending", "ready", "failed", "deleted"], default: "pending", index: true },
  publicUrl: { type: String },
  uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  variantIds: [{ type: Schema.Types.ObjectId, ref: "ProductVariant" }]
}, { timestamps: true, versionKey: false });

mediaAssetSchema.index({ workspaceId: 1, createdAt: -1 });
export const MediaAsset = model("MediaAsset", mediaAssetSchema);
