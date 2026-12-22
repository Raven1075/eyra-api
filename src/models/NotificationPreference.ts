import { Schema, model } from "mongoose";

const preferenceSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
  categories: {
    orders: { type: Boolean, default: true },
    payments: { type: Boolean, default: true },
    inventory: { type: Boolean, default: true },
    delivery: { type: Boolean, default: true },
    workspace: { type: Boolean, default: true },
    personal: { type: Boolean, default: true }
  }
}, { timestamps: true, versionKey: false });
preferenceSchema.index({ userId: 1, workspaceId: 1 }, { unique: true });
export const NotificationPreference = model("NotificationPreference", preferenceSchema);
