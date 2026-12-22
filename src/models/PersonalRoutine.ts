import { Schema, model } from "mongoose";

const personalRoutineSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 3000, default: "" },
  frequency: { type: String, enum: ["daily", "weekly", "monthly"], required: true },
  daysOfWeek: [{ type: Number, min: 0, max: 6 }],
  dayOfMonth: { type: Number, min: 1, max: 31 },
  timeOfDay: { type: String, trim: true, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
  timezone: { type: String, trim: true, maxlength: 80, default: "Africa/Nairobi" },
  startsAt: { type: Date, required: true },
  endsAt: Date,
  isActive: { type: Boolean, default: true, index: true },
  lastCompletedAt: Date,
  lastGeneratedAt: Date
}, { timestamps: true, versionKey: false });
personalRoutineSchema.index({ workspaceId: 1, isActive: 1, frequency: 1 });
export const PersonalRoutine = model("PersonalRoutine", personalRoutineSchema);
