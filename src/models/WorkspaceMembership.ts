import { Schema, model } from "mongoose";

const membershipSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  role: { type: String, enum: ["owner", "admin", "manager", "staff", "viewer"], required: true },
  status: { type: String, enum: ["active", "invited", "revoked"], default: "active", index: true },
  permissions: [{ type: String, trim: true }]
}, { timestamps: true, versionKey: false });

membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
export const WorkspaceMembership = model("WorkspaceMembership", membershipSchema);
