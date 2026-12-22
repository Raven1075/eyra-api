import { Schema, model } from "mongoose";

const catalogueImportSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  fileName: { type: String, required: true, maxlength: 240 },
  status: { type: String, enum: ["validated", "processing", "completed", "failed"], default: "validated", index: true },
  totalRows: { type: Number, required: true, min: 0 },
  validRows: { type: Number, required: true, min: 0 },
  errorRows: { type: Number, required: true, min: 0 },
  summary: {
    createProducts: { type: Number, default: 0 },
    updateVariants: { type: Number, default: 0 },
    createVariants: { type: Number, default: 0 }
  },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  completedAt: Date
}, { timestamps: true, versionKey: false });

catalogueImportSchema.index({ workspaceId: 1, createdAt: -1 });
export const CatalogueImport = model("CatalogueImport", catalogueImportSchema);

const catalogueImportRowSchema = new Schema({
  importId: { type: Schema.Types.ObjectId, ref: "CatalogueImport", required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  rowNumber: { type: Number, required: true },
  action: { type: String, enum: ["create_product", "create_variant", "update_variant", "error"], required: true },
  sku: String,
  productTitle: String,
  payload: { type: Schema.Types.Mixed },
  errors: [{ type: String }]
}, { timestamps: true, versionKey: false });

catalogueImportRowSchema.index({ importId: 1, rowNumber: 1 }, { unique: true });
export const CatalogueImportRow = model("CatalogueImportRow", catalogueImportRowSchema);
