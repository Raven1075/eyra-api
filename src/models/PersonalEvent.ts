import { Schema, model } from "mongoose";

const personalEventSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 10000, default: "" },
  startsAt: { type: Date, required: true, index: true },
  endsAt: { type: Date, required: true },
  allDay: { type: Boolean, default: false },
  location: { type: String, trim: true, maxlength: 300 },
  timezone: { type: String, trim: true, maxlength: 80, default: "Africa/Nairobi" },
  color: { type: String, trim: true, maxlength: 24 }
}, { timestamps: true, versionKey: false });
personalEventSchema.index({ workspaceId: 1, startsAt: 1, endsAt: 1 });
export const PersonalEvent = model("PersonalEvent", personalEventSchema);
