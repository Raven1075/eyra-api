import { Schema, model } from "mongoose";

const deliveryZoneSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
  key: { type: String, required: true, trim: true, lowercase: true, maxlength: 80 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500 },
  aliases: { type: [String], default: [] },
  fee: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3, default: "KES" },
  active: { type: Boolean, default: true, index: true },
  sortOrder: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true, versionKey: false });

deliveryZoneSchema.index({ workspaceId: 1, key: 1 }, { unique: true });
deliveryZoneSchema.index({ workspaceId: 1, active: 1, sortOrder: 1 });
export const DeliveryZone = model("DeliveryZone", deliveryZoneSchema);
