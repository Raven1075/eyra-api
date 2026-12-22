import { Router } from "express";
import mongoose from "mongoose";
import * as XLSX from "xlsx";
import { z } from "zod";
import { CatalogueImport, CatalogueImportRow } from "../models/CatalogueImport.js";
import { Product } from "../models/Product.js";
import { ProductVariant } from "../models/ProductVariant.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryTransaction } from "../models/InventoryTransaction.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const catalogueImportsRouter = Router();
catalogueImportsRouter.use(authenticate, requireWorkspace);

const rowSchema = z.object({
  productTitle: z.string().trim().min(2).max(180),
  sku: z.string().trim().min(1).max(80),
  sellingPrice: z.coerce.number().finite().min(0),
  stock: z.coerce.number().int().min(0).default(0),
  costPrice: z.coerce.number().finite().min(0).optional(),
  brand: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(20000).optional(),
  barcode: z.string().trim().max(100).optional(),
  colour: z.string().trim().max(80).optional(),
  size: z.string().trim().max(80).optional(),
  reorderLevel: z.coerce.number().int().min(0).default(0)
}).passthrough();

const slugify = (value: string) => value.toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

catalogueImportsRouter.post("/preview", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    const body = z.object({
      fileName: z.string().trim().min(1).max(240),
      fileBase64: z.string().min(1).max(7_000_000)
    }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "A CSV or Excel file (base64, maximum 5 MB) is required", details: body.error.flatten() });
      return;
    }
    const bytes = Buffer.from(body.data.fileBase64, "base64");
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) {
      res.status(413).json({ error: "Import file must be between 1 byte and 5 MB" }); return;
    }
    const extension = body.data.fileName.toLowerCase().split(".").pop();
    if (!["csv", "xlsx", "xls"].includes(extension ?? "")) {
      res.status(415).json({ error: "Only CSV, XLSX and XLS files are supported" }); return;
    }
    const workbook = XLSX.read(bytes, { type: "buffer", cellDates: false });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) { res.status(400).json({ error: "The workbook has no worksheets" }); return; }
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName]!, { defval: "" });
    if (!rawRows.length || rawRows.length > 1000) {
      res.status(400).json({ error: "Import must contain between 1 and 1,000 data rows" }); return;
    }
    const existing = await ProductVariant.find({
      workspaceId: req.auth!.workspaceId,
      sku: { $in: rawRows.map(r => String(r.sku ?? "").trim().toUpperCase()).filter(Boolean) }
    }).select("_id sku").lean();
    const existingBySku = new Map(existing.map(v => [v.sku.toUpperCase(), v._id]));
    const seen = new Set<string>();
    const staged = rawRows.map((raw, index) => {
      const parsed = rowSchema.safeParse({
        productTitle: raw.productTitle ?? raw["Product Title"] ?? raw.title,
        sku: raw.sku ?? raw.SKU,
        sellingPrice: raw.sellingPrice ?? raw["Selling Price"],
        stock: raw.stock ?? raw.quantity ?? 0,
        costPrice: raw.costPrice ?? raw["Cost Price"] ?? undefined,
        brand: raw.brand ?? raw.Brand ?? undefined,
        category: raw.category ?? raw.Category ?? undefined,
        description: raw.description ?? raw.Description ?? undefined,
        barcode: raw.barcode ?? raw.Barcode ?? undefined,
        colour: raw.colour ?? raw.color ?? raw.Colour ?? undefined,
        size: raw.size ?? raw.Size ?? undefined,
        reorderLevel: raw.reorderLevel ?? raw["Reorder Level"] ?? 0
      });
      if (!parsed.success) return {
        rowNumber: index + 2, action: "error" as const, sku: String(raw.sku ?? ""),
        productTitle: String(raw.productTitle ?? raw["Product Title"] ?? ""),
        payload: raw, errors: parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`)
      };
      const data = parsed.data;
      const sku = data.sku.toUpperCase();
      const errors = seen.has(sku) ? ["Duplicate SKU in this import file"] : [];
      seen.add(sku);
      const matched = existingBySku.get(sku);
      return {
        rowNumber: index + 2,
        action: errors.length ? "error" as const : matched ? "update_variant" as const : "create_variant" as const,
        sku, productTitle: data.productTitle, payload: { ...data, sku },
        errors, ...(matched ? { matchedVariantId: matched } : {})
      };
    });
    const valid = staged.filter(r => r.action !== "error");
    const createProducts = staged.filter(r => r.action === "create_variant").length;
    const updateVariants = staged.filter(r => r.action === "update_variant").length;
    const batch = await CatalogueImport.create({
      workspaceId: req.auth!.workspaceId, fileName: body.data.fileName,
      status: "validated", totalRows: staged.length, validRows: valid.length,
      errorRows: staged.length - valid.length,
      summary: { createProducts: 0, createVariants: createProducts, updateVariants },
      createdBy: req.auth!.userId
    });
    await CatalogueImportRow.insertMany(staged.map(r => ({
      importId: batch._id, workspaceId: req.auth!.workspaceId,
      rowNumber: r.rowNumber, action: r.action, sku: r.sku,
      productTitle: r.productTitle, payload: r.payload, errors: r.errors,
      ...("matchedVariantId" in r && r.matchedVariantId ? { matchedVariantId: r.matchedVariantId } : {})
    })));
    res.status(201).json({
      importId: batch.id, status: batch.status,
      summary: { totalRows: staged.length, validRows: valid.length, errorRows: staged.length - valid.length,
        createVariants: createProducts, updateVariants },
      rows: staged
    });
  } catch (error) { next(error); }
});

catalogueImportsRouter.get("/:importId", requirePermission("catalogue:read"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.importId)) {
      res.status(400).json({ error: "Invalid import ID" }); return;
    }
    const batch = await CatalogueImport.findOne({ _id: req.params.importId, workspaceId: req.auth!.workspaceId }).lean();
    if (!batch) { res.status(404).json({ error: "Import not found" }); return; }
    const rows = await CatalogueImportRow.find({ importId: batch._id, workspaceId: req.auth!.workspaceId }).sort({ rowNumber: 1 }).lean();
    res.json({ import: batch, rows });
  } catch (error) { next(error); }
});

catalogueImportsRouter.post("/:importId/commit", requirePermission("catalogue:write"), async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.importId)) {
    res.status(400).json({ error: "Invalid import ID" }); return;
  }
  const session = await mongoose.startSession();
  try {
    let output: unknown;
    await session.withTransaction(async () => {
      const batch = await CatalogueImport.findOne({
        _id: req.params.importId, workspaceId: req.auth!.workspaceId, status: "validated"
      }).session(session);
      if (!batch) throw Object.assign(new Error("Import not found, already processed, or unavailable"), { status: 409 });
      const rows = await CatalogueImportRow.find({
        importId: batch._id, workspaceId: req.auth!.workspaceId,
        action: { $in: ["create_product", "create_variant", "update_variant"] }
      }).sort({ rowNumber: 1 }).session(session);
      let createdProducts = 0, createdVariants = 0, updatedVariants = 0, stockChanges = 0;
      for (const row of rows) {
        const data = row.payload as Record<string, any>;
        if (row.action === "update_variant") {
          const variant = await ProductVariant.findOne({
            workspaceId: req.auth!.workspaceId, sku: String(data.sku).toUpperCase()
          }).session(session);
          if (!variant) throw Object.assign(new Error(`Existing SKU ${data.sku} was not found; generate a new preview`), { status: 409 });
          variant.sellingPrice = Number(data.sellingPrice);
          if (data.costPrice !== undefined) variant.costPrice = Number(data.costPrice);
          if (data.barcode) variant.barcode = data.barcode;
          variant.updatedBy = req.auth!.userId;
          await variant.save({ session });
          const balance = await InventoryBalance.findOne({ workspaceId: req.auth!.workspaceId, variantId: variant._id }).session(session);
          if (!balance) throw Object.assign(new Error(`Inventory balance missing for SKU ${data.sku}`), { status: 409 });
          const delta = Number(data.stock) - balance.quantityOnHand;
          if (delta && Number(data.stock) < balance.quantityReserved) {
            throw Object.assign(new Error(`Stock for SKU ${data.sku} cannot be lower than reserved stock`), { status: 409 });
          }
          if (delta) {
            balance.quantityOnHand = Number(data.stock);
            balance.reorderLevel = Number(data.reorderLevel ?? 0);
            await balance.save({ session });
            await InventoryTransaction.create([{
              workspaceId: req.auth!.workspaceId, variantId: variant!._id, type: "adjustment",
              quantityChange: delta, quantityAfter: balance.quantityOnHand,
              reason: "Catalogue import stock update", reference: batch.id, performedBy: req.auth!.userId
            }], { session });
            stockChanges++;
          }
          updatedVariants++;
          continue;
        }
        let product = await Product.findOne({
          workspaceId: req.auth!.workspaceId, title: data.productTitle, status: { $ne: "archived" }
        }).session(session);
        let productId = product?._id;
        if (!productId) {
          const baseSlug = slugify(String(data.productTitle));
          const [created] = await Product.create([{
            workspaceId: req.auth!.workspaceId, title: data.productTitle,
            slug: `${baseSlug}-${String(data.sku).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(-20)}`,
            brand: data.brand, category: data.category, description: data.description,
            status: "draft", createdBy: req.auth!.userId, updatedBy: req.auth!.userId
          }], { session });
          if (!created) throw Object.assign(new Error("Product creation failed"), { status: 500 });
          productId = created._id;
          createdProducts++;
        }
        const [variant] = await ProductVariant.create([{
          workspaceId: req.auth!.workspaceId, productId, sku: data.sku,
          barcode: data.barcode, label: [data.colour, data.size].filter(Boolean).join(" / ") || undefined,
          attributes: { ...(data.colour ? { colour: data.colour } : {}), ...(data.size ? { size: data.size } : {}) },
          sellingPrice: Number(data.sellingPrice), costPrice: data.costPrice,
          currency: "KES", createdBy: req.auth!.userId, updatedBy: req.auth!.userId
        }], { session });
        await InventoryBalance.create([{
          workspaceId: req.auth!.workspaceId, variantId: variant!._id,
          quantityOnHand: Number(data.stock), quantityReserved: 0, reorderLevel: Number(data.reorderLevel ?? 0)
        }], { session });
        if (Number(data.stock) > 0) await InventoryTransaction.create([{
          workspaceId: req.auth!.workspaceId, variantId: variant!._id, type: "adjustment",
          quantityChange: Number(data.stock), quantityAfter: Number(data.stock),
          reason: "Catalogue import opening stock", reference: batch.id, performedBy: req.auth!.userId
        }], { session });
        createdVariants++;
      }
      batch.status = "completed";
      batch.completedAt = new Date();
      await batch.save({ session });
      output = { importId: batch.id, status: batch.status, createdProducts, createdVariants, updatedVariants, stockChanges, skippedRows: batch.errorRows };
    });
    res.json(output);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status) { res.status(status).json({ error: (error as Error).message }); return; }
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "SKU or product slug conflict; no import changes were committed" }); return;
    }
    next(error);
  } finally { await session.endSession(); }
});
