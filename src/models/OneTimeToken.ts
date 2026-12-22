import { Schema, model } from "mongoose";

const oneTimeTokenSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  purpose: { type: String, enum: ["verify_email", "reset_password"], required: true, index: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  usedAt: Date
}, { timestamps: true, versionKey: false });

export const OneTimeToken = model("OneTimeToken", oneTimeTokenSchema);
