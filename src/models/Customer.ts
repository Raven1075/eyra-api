import { Schema, model } from "mongoose";

const addressSchema = new Schema({
  label: { type: String, trim: true, maxlength: 60 },
  recipientName: { type: String, trim: true, maxlength: 160 },
  phone: { type: String, trim: true, maxlength: 40 },
  address: { type: String, required: true, trim: true, maxlength: 1000 },
  zone: { type: String, trim: true, maxlength: 120 },
  isDefault: { type: Boolean, default: false }
}, { _id: true });

const noteSchema = new Schema({
  body: { type: String, required: true, trim: true, maxlength: 3000 },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const customerSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  phone: { type: String, required: true, trim: true, maxlength: 40 },
  normalizedPhone: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true, maxlength: 254 },
  addresses: { type: [addressSchema], default: [] },
  tags: { type: [{ type: String, trim: true, maxlength: 40 }], default: [] },
  notes: { type: [noteSchema], default: [] },
  totalOrders: { type: Number, default: 0, min: 0 },
  lastOrderAt: Date,
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true, versionKey: false });

customerSchema.index({ workspaceId: 1, normalizedPhone: 1 }, { unique: true });
customerSchema.index({ workspaceId: 1, name: 1 });
export const Customer = model("Customer", customerSchema);
