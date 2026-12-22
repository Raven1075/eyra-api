import { Schema, model } from "mongoose";

const personalProjectSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 5000, default: "" },
  status: { type: String, enum: ["active", "on_hold", "completed", "archived"], default: "active", index: true },
  color: { type: String, trim: true, maxlength: 24 },
  startAt: Date,
  dueAt: Date
}, { timestamps: true, versionKey: false });
personalProjectSchema.index({ workspaceId: 1, status: 1, updatedAt: -1 });
export const PersonalProject = model("PersonalProject", personalProjectSchema);
