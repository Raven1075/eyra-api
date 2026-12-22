import { Schema, model } from "mongoose";

const invitationSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, index: true },
  role: { type: String, enum: ["admin", "manager", "staff", "viewer"], required: true },
  permissions: [{ type: String, trim: true }],
  tokenHash: { type: String, required: true, unique: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  acceptedAt: Date,
  revokedAt: Date
}, { timestamps: true, versionKey: false });

invitationSchema.index({ workspaceId: 1, email: 1, acceptedAt: 1, revokedAt: 1 });
export const WorkspaceInvitation = model("WorkspaceInvitation", invitationSchema);
