import { Schema, model } from "mongoose";

const expenseSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, required: true, trim: true, maxlength: 240 },
  amount: { type: Number, required: true, min: 0.01 },
  currency: { type: String, required: true, uppercase: true, default: "KES", minlength: 3, maxlength: 3 },
  incurredAt: { type: Date, required: true, index: true },
  status: { type: String, enum: ["paid", "unpaid"], default: "paid", index: true },
  paymentMethod: { type: String, enum: ["mpesa", "bank_transfer", "card", "cash", "other"] },
  reference: { type: String, trim: true, maxlength: 180 },
  vendor: { type: String, trim: true, maxlength: 160 },
  notes: { type: String, trim: true, maxlength: 2000 },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true, versionKey: false });

expenseSchema.index({ workspaceId: 1, incurredAt: -1 });
expenseSchema.index({ workspaceId: 1, category: 1, incurredAt: -1 });
export const Expense = model("Expense", expenseSchema);
