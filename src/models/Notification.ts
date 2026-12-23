import { Schema, model } from "mongoose";

const notificationSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  category: { type: String, enum: ["orders", "payments", "inventory", "delivery", "workspace", "personal"], required: true },
  type: { type: String, required: true, trim: true, maxlength: 100 },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  body: { type: String, required: true, trim: true, maxlength: 500 },
  data: { type: Schema.Types.Mixed, default: {} },
  readAt: Date,
  createdAt: { type: Date, default: Date.now, index: true },
  sourceKey: { type: String, trim: true, maxlength: 180 }
}, { versionKey: false });

notificationSchema.index({ userId: 1, workspaceId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, workspaceId: 1, readAt: 1 });
notificationSchema.index({ sourceKey: 1 }, { unique: true, sparse: true });
export const Notification = model("Notification", notificationSchema);
