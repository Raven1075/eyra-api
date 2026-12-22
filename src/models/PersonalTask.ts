import { Schema, model } from "mongoose";

const checklistItemSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  completedAt: Date
}, { _id: true });

const personalTaskSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  projectId: { type: Schema.Types.ObjectId, ref: "PersonalProject", default: null, index: true },
  generatedFromRoutineId: { type: Schema.Types.ObjectId, ref: "PersonalRoutine", default: null },
  routineOccurrenceKey: { type: String, default: null },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 10000, default: "" },
  status: { type: String, enum: ["todo", "in_progress", "completed", "cancelled"], default: "todo", index: true },
  priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal", index: true },
  dueAt: Date,
  startAt: Date,
  completedAt: Date,
  reminderAt: Date,
  tags: [{ type: String, trim: true, maxlength: 40 }],
  checklist: { type: [checklistItemSchema], default: [] },
  sortOrder: { type: Number, default: 0 }
}, { timestamps: true, versionKey: false });
personalTaskSchema.index({ workspaceId: 1, status: 1, dueAt: 1 });
personalTaskSchema.index({ workspaceId: 1, projectId: 1, sortOrder: 1 });
personalTaskSchema.index({ workspaceId: 1, generatedFromRoutineId: 1, routineOccurrenceKey: 1 }, { unique: true, partialFilterExpression: { generatedFromRoutineId: { $type: "objectId" }, routineOccurrenceKey: { $type: "string" } } });
export const PersonalTask = model("PersonalTask", personalTaskSchema);
