import { Schema, model } from "mongoose";

const auditLogSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  action: { type: String, required: true, trim: true, maxlength: 100, index: true },
  targetType: { type: String, required: true, trim: true, maxlength: 80 },
  targetId: { type: Schema.Types.ObjectId },
  metadata: { type: Schema.Types.Mixed, default: {} },
  occurredAt: { type: Date, default: Date.now, index: true }
}, { versionKey: false });

auditLogSchema.index({ workspaceId: 1, occurredAt: -1 });
export const AuditLog = model("AuditLog", auditLogSchema);
