import { Schema, model } from "mongoose";

const workspaceSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  type: { type: String, enum: ["personal", "business"], required: true, index: true },
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  status: { type: String, enum: ["active", "suspended"], default: "active" },
  settings: {
    currency: { type: String, default: "KES" },
    timezone: { type: String, default: "Africa/Nairobi" }
  }
}, { timestamps: true, versionKey: false });

workspaceSchema.index({ ownerUserId: 1, type: 1 });
export const Workspace = model("Workspace", workspaceSchema);
