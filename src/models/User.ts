import { Schema, model } from "mongoose";

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  phone: { type: String, trim: true },
  displayName: { type: String, required: true, trim: true, maxlength: 80 },
  passwordHash: { type: String, required: true, select: false },
  emailVerifiedAt: Date,
  status: { type: String, enum: ["active", "suspended", "pending"], default: "pending", index: true },
  passwordChangedAt: Date
}, { timestamps: true, versionKey: false });

export const User = model("User", userSchema);
