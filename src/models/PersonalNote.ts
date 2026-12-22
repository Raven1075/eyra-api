import { Schema, model } from "mongoose";

const personalNoteSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  content: { type: String, default: "", maxlength: 100000 },
  pinnedAt: Date,
  archivedAt: Date,
  tags: [{ type: String, trim: true, maxlength: 40 }]
}, { timestamps: true, versionKey: false });
personalNoteSchema.index({ workspaceId: 1, updatedAt: -1 });
personalNoteSchema.index({ workspaceId: 1, pinnedAt: -1 });
export const PersonalNote = model("PersonalNote", personalNoteSchema);
