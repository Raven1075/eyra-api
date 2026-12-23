import { Schema, model } from "mongoose";

const personalReminderSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  body: { type: String, trim: true, maxlength: 2000, default: "" },
  remindAt: { type: Date, required: true, index: true },
  status: { type: String, enum: ["scheduled", "completed", "dismissed"], default: "scheduled", index: true },
  completedAt: Date,
  notifiedAt: Date
}, { timestamps: true, versionKey: false });
personalReminderSchema.index({ workspaceId: 1, status: 1, remindAt: 1 });
export const PersonalReminder = model("PersonalReminder", personalReminderSchema);
