import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Product } from "../models/Product.js";
import { ProductVariant } from "../models/ProductVariant.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryTransaction } from "../models/InventoryTransaction.js";
import { notifyWorkspace } from "../services/notifications.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const catalogueRouter = Router();
catalogueRouter.use(authenticate, requireWorkspace);

const variantSchema = z.object({
  sku: z.string().trim().min(1).max(80),
  barcode: z.string().trim().max(100).optional(),
  label: z.string().trim().max(120).optional(),
  attributes: z.record(z.string(), z.string().max(80)).default({}),
  sellingPrice: z.number().finite().min(0),
  costPrice: z.number().finite().min(0).optional(),
  currency: z.string().trim().length(3).default("KES"),
  openingStock: z.number().int().min(0).default(0),
  reorderLevel: z.number().int().min(0).default(0)
});
const productSchema = z.object({
  title: z.string().trim().min(2).max(180),
  slug: z.string().trim().min(2).max(200).optional(),
  brand: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(20000).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(40).default([]),
  seo: z.object({
    title: z.string().trim().max(180).optional(),
    description: z.string().trim().max(320).optional(),
    keywords: z.array(z.string().trim().max(60)).max(30).default([])
  }).default({}),
  variants: z.array(variantSchema).min(1).max(100)
});
const adjustmentSchema = z.object({
  variantId: z.string().refine(mongoose.isValidObjectId),
  type: z.enum(["received", "return", "damaged", "adjustment"]),
  quantityChange: z.number().int().min(-100000).max(100000).refine(v => v !== 0),
  reason: z.string().trim().min(3).max(500),
  reference: z.string().trim().max(120).optional(),
  reorderLevel: z.number().int().min(0).optional()
});

const makeSlug = (value: string) => value.toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");


const updateProductSchema = z.object({
  title: z.string().trim().min(2).max(180).optional(),
  brand: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(20000).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(40).optional(),
  seo: z.object({
    title: z.string().trim().max(180).optional(),
    description: z.string().trim().max(320).optional(),
    keywords: z.array(z.string().trim().max(60)).max(30).optional()
  }).optional()
}).strict();

catalogueRouter.patch("/products/:productId", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId)) {
      res.status(400).json({ error: "Invalid product ID" });
      return;
    }
    const parsed = updateProductSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide valid product fields to update" });
      return;
    }
    const product = await Product.findOneAndUpdate(
      { _id: req.params.productId, workspaceId: req.auth!.workspaceId, status: { $ne: "archived" } },
      { $set: { ...parsed.data, updatedBy: req.auth!.userId } },
      { new: true, runValidators: true }
    );
    if (!product) {
      res.status(404).json({ error: "Product not found or archived" });
      return;
    }
    res.json({ product });
  } catch (error) { next(error); }
});

catalogueRouter.post("/products/:productId/publish", requirePermission("catalogue:publish"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId)) {
      res.status(400).json({ error: "Invalid product ID" });
      return;
    }
    const product = await Product.findOne({
      _id: req.params.productId, workspaceId: req.auth!.workspaceId, status: { $ne: "archived" }
    });
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    const activeVariants = await ProductVariant.countDocuments({
      workspaceId: req.auth!.workspaceId, productId: product._id, status: "active"
    });
    if (activeVariants < 1) {
      res.status(400).json({ error: "Add at least one active variant before publishing" });
      return;
    }
    product.status = "active";
    product.updatedBy = req.auth!.userId;
    await product.save();
    res.json({ product });
  } catch (error) { next(error); }
});

catalogueRouter.post("/products/:productId/archive", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId)) {
      res.status(400).json({ error: "Invalid product ID" });
      return;
    }
    const product = await Product.findOneAndUpdate(
      { _id: req.params.productId, workspaceId: req.auth!.workspaceId },
      { $set: { status: "archived", updatedBy: req.auth!.userId } },
      { new: true }
    );
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    await ProductVariant.updateMany(
      { workspaceId: req.auth!.workspaceId, productId: product._id },
      { $set: { status: "archived", updatedBy: req.auth!.userId } }
    );
    res.json({ message: "Product archived", productId: product.id });
  } catch (error) { next(error); }
});


const addVariantSchema = variantSchema.omit({ openingStock: true, reorderLevel: true }).extend({
  openingStock: z.number().int().min(0).default(0),
  reorderLevel: z.number().int().min(0).default(0)
});
const variantUpdateSchema = z.object({
  sku: z.string().trim().min(1).max(80).optional(),
  barcode: z.string().trim().max(100).optional(),
  label: z.string().trim().max(120).optional(),
  attributes: z.record(z.string(), z.string().max(80)).optional(),
  sellingPrice: z.number().finite().min(0).optional(),
  costPrice: z.number().finite().min(0).optional(),
  currency: z.string().trim().length(3).optional(),
  status: z.enum(["active", "archived"]).optional()
}).strict();

catalogueRouter.post("/products/:productId/variants", requirePermission("catalogue:write"), async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.productId)) {
    res.status(400).json({ error: "Invalid product ID" });
    return;
  }
  const parsed = addVariantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid variant details", details: parsed.error.flatten() });
    return;
  }
  const session = await mongoose.startSession();
  const lowStockAlerts: Array<{ sku: string; available: number; reorderLevel: number }> = [];
  try {
    let result: unknown;
    await session.withTransaction(async () => {
      const product = await Product.findOne({
        _id: req.params.productId, workspaceId: req.auth!.workspaceId, status: { $ne: "archived" }
      }).session(session);
      if (!product) throw Object.assign(new Error("Product not found"), { status: 404 });
      const data = parsed.data;
      const [variant] = await ProductVariant.create([{
        workspaceId: req.auth!.workspaceId, productId: product._id,
        sku: data.sku, barcode: data.barcode, label: data.label, attributes: data.attributes,
        sellingPrice: data.sellingPrice, costPrice: data.costPrice, currency: data.currency,
        createdBy: req.auth!.userId, updatedBy: req.auth!.userId
      }], { session });
      const [balance] = await InventoryBalance.create([{
        workspaceId: req.auth!.workspaceId, variantId: variant!._id,
        quantityOnHand: data.openingStock, quantityReserved: 0, reorderLevel: data.reorderLevel
      }], { session });
      if (data.openingStock > 0) {
        await InventoryTransaction.create([{
          workspaceId: req.auth!.workspaceId, variantId: variant!._id,
          type: "adjustment", quantityChange: data.openingStock,
          quantityAfter: data.openingStock, reason: "Opening stock",
          performedBy: req.auth!.userId
        }], { session });
      }
      result = { variant, balance };
    });
    res.status(201).json(result);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "SKU already exists in this workspace" });
      return;
    }
    const status = (error as { status?: number }).status;
    if (status) {
      res.status(status).json({ error: (error as Error).message });
      return;
    }
    next(error);
  } finally { await session.endSession(); }
});

catalogueRouter.patch("/variants/:variantId", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.variantId)) {
      res.status(400).json({ error: "Invalid variant ID" });
      return;
    }
    const parsed = variantUpdateSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide valid variant fields to update" });
      return;
    }
    const variant = await ProductVariant.findOneAndUpdate(
      { _id: req.params.variantId, workspaceId: req.auth!.workspaceId },
      { $set: { ...parsed.data, updatedBy: req.auth!.userId } },
      { new: true, runValidators: true }
    );
    if (!variant) {
      res.status(404).json({ error: "Variant not found" });
      return;
    }
    res.json({ variant });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "SKU already exists in this workspace" });
      return;
    }
    next(error);
  }
});

catalogueRouter.get("/products", requirePermission("catalogue:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (["draft", "active", "archived"].includes(String(req.query.status))) filter.status = req.query.status;
    if (req.query.search && String(req.query.search).trim()) {
      filter.$text = { $search: String(req.query.search).trim().slice(0, 100) };
    }
    const [items, total] = await Promise.all([
      Product.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(filter)
    ]);
    const ids = items.map(item => item._id);
    const variants = await ProductVariant.find({
      workspaceId: req.auth!.workspaceId, productId: { $in: ids }, status: "active"
    }).lean();
    const variantIds = variants.map(item => item._id);
    const balances = await InventoryBalance.find({
      workspaceId: req.auth!.workspaceId, variantId: { $in: variantIds }
    }).lean();
    const balanceByVariant = new Map(balances.map(item => [item.variantId.toString(), item]));
    res.json({
      items: items.map(item => ({
        ...item,
        variants: variants.filter(v => v.productId.toString() === item._id.toString()).map(v => {
          const balance = balanceByVariant.get(v._id.toString());
          return {
            ...v, quantityOnHand: balance?.quantityOnHand ?? 0,
            quantityReserved: balance?.quantityReserved ?? 0,
            quantityAvailable: (balance?.quantityOnHand ?? 0) - (balance?.quantityReserved ?? 0)
          };
        })
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  } catch (error) { next(error); }
});

catalogueRouter.get("/products/:productId", requirePermission("catalogue:read"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId)) {
      res.status(400).json({ error: "Invalid product ID" });
      return;
    }
    const product = await Product.findOne({
      _id: req.params.productId, workspaceId: req.auth!.workspaceId
    }).lean();
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    const variants = await ProductVariant.find({
      workspaceId: req.auth!.workspaceId, productId: product._id
    }).lean();
    const balances = await InventoryBalance.find({
      workspaceId: req.auth!.workspaceId, variantId: { $in: variants.map(v => v._id) }
    }).lean();
    const balanceById = new Map(balances.map(b => [b.variantId.toString(), b]));
    res.json({
      product,
      variants: variants.map(v => {
        const b = balanceById.get(v._id.toString());
        return {
          ...v, quantityOnHand: b?.quantityOnHand ?? 0,
          quantityReserved: b?.quantityReserved ?? 0,
          quantityAvailable: (b?.quantityOnHand ?? 0) - (b?.quantityReserved ?? 0),
          reorderLevel: b?.reorderLevel ?? 0
        };
      })
    });
  } catch (error) { next(error); }
});

catalogueRouter.post("/products", requirePermission("catalogue:write"), async (req, res, next) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid product details", details: parsed.error.flatten() });
    return;
  }
  const session = await mongoose.startSession();
  try {
    let response: unknown;
    await session.withTransaction(async () => {
      const data = parsed.data;
      const slug = makeSlug(data.slug || data.title);
      const [product] = await Product.create([{
        workspaceId: req.auth!.workspaceId, title: data.title, slug,
        brand: data.brand, category: data.category, description: data.description,
        tags: data.tags, seo: data.seo, status: "draft",
        createdBy: req.auth!.userId, updatedBy: req.auth!.userId
      }], { session });
      const variants = await ProductVariant.create(data.variants.map(v => ({
        workspaceId: req.auth!.workspaceId, productId: product!._id,
        sku: v.sku, barcode: v.barcode, label: v.label, attributes: v.attributes,
        sellingPrice: v.sellingPrice, costPrice: v.costPrice, currency: v.currency,
        createdBy: req.auth!.userId, updatedBy: req.auth!.userId
      })), { session });
      const balances = data.variants.map((v, i) => ({
        workspaceId: req.auth!.workspaceId, variantId: variants[i]!._id,
        quantityOnHand: v.openingStock, quantityReserved: 0, reorderLevel: v.reorderLevel
      }));
      await InventoryBalance.create(balances, { session });
      const ledger = data.variants.map((v, i) => ({
        workspaceId: req.auth!.workspaceId, variantId: variants[i]!._id,
        type: "adjustment", quantityChange: v.openingStock,
        quantityAfter: v.openingStock, reason: "Opening stock",
        performedBy: req.auth!.userId
      })).filter(v => v.quantityChange > 0);
      if (ledger.length) await InventoryTransaction.create(ledger, { session });
      response = { product, variants };
    });
    res.status(201).json(response);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "Product slug or SKU already exists in this workspace" });
      return;
    }
    next(error);
  } finally {
    await session.endSession();
  }
});

catalogueRouter.post("/inventory/adjustments", requirePermission("inventory:write"), async (req, res, next) => {
  const parsed = adjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid inventory adjustment", details: parsed.error.flatten() });
    return;
  }
  const session = await mongoose.startSession();
  const lowStockAlerts: Array<{ sku: string; available: number; reorderLevel: number }> = [];
  try {
    let result: unknown;
    await session.withTransaction(async () => {
      const variant = await ProductVariant.findOne({
        _id: parsed.data.variantId, workspaceId: req.auth!.workspaceId, status: "active"
      }).session(session);
      if (!variant) throw Object.assign(new Error("Variant not found"), { status: 404 });
      const previousBalance = await InventoryBalance.findOne({
        workspaceId: req.auth!.workspaceId, variantId: variant._id
      }).session(session);
      const previousAvailable = previousBalance
        ? previousBalance.quantityOnHand - previousBalance.quantityReserved : 0;
      const balance = await InventoryBalance.findOneAndUpdate(
        {
          workspaceId: req.auth!.workspaceId, variantId: variant._id,
          quantityOnHand: { $gte: Math.max(0, -parsed.data.quantityChange) }
        },
        {
          $inc: { quantityOnHand: parsed.data.quantityChange },
          ...(parsed.data.reorderLevel === undefined ? {} : { $set: { reorderLevel: parsed.data.reorderLevel } })
        },
        { new: true, session }
      );
      if (!balance) throw Object.assign(new Error("Insufficient stock or inventory balance missing"), { status: 409 });
      if (balance.quantityOnHand < balance.quantityReserved) {
        throw Object.assign(new Error("Adjustment would reduce stock below reserved quantity"), { status: 409 });
      }
      const [transaction] = await InventoryTransaction.create([{
        workspaceId: req.auth!.workspaceId, variantId: variant._id,
        type: parsed.data.type, quantityChange: parsed.data.quantityChange,
        quantityAfter: balance.quantityOnHand, reason: parsed.data.reason,
        reference: parsed.data.reference, performedBy: req.auth!.userId
      }], { session });
      const available = balance.quantityOnHand - balance.quantityReserved;
      if (previousBalance && previousAvailable > balance.reorderLevel && available <= balance.reorderLevel) {
        lowStockAlerts.push({ sku: variant.sku, available, reorderLevel: balance.reorderLevel });
      }
      result = {
        balance: {
          quantityOnHand: balance.quantityOnHand,
          quantityReserved: balance.quantityReserved,
          quantityAvailable: balance.quantityOnHand - balance.quantityReserved,
          reorderLevel: balance.reorderLevel
        },
        transaction
      };
    });
    if (lowStockAlerts.length > 0) {
      const alert = lowStockAlerts[0]!;
      void notifyWorkspace({
        workspaceId: req.auth!.workspaceId!, category: "inventory", type: "inventory.low_stock",
        title: "Low stock alert",
        body: `SKU ${alert.sku} has ${alert.available} available; reorder level is ${alert.reorderLevel}.`,
        data: { sku: alert.sku, available: alert.available, reorderLevel: alert.reorderLevel }
      }).catch(error => console.error("Low stock notification failed", error));
    }
    res.json(result);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status) {
      res.status(status).json({ error: (error as Error).message });
      return;
    }
    next(error);
  } finally { await session.endSession(); }
});

catalogueRouter.get("/inventory", requirePermission("inventory:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const [items, total] = await Promise.all([
      InventoryBalance.find({ workspaceId: req.auth!.workspaceId })
        .sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryBalance.countDocuments({ workspaceId: req.auth!.workspaceId })
    ]);
    const variants = await ProductVariant.find({
      workspaceId: req.auth!.workspaceId, _id: { $in: items.map(i => i.variantId) }
    }).lean();
    const products = await Product.find({
      workspaceId: req.auth!.workspaceId, _id: { $in: variants.map(v => v.productId) }
    }).select("title slug brand").lean();
    const variantById = new Map(variants.map(v => [v._id.toString(), v]));
    const productById = new Map(products.map(p => [p._id.toString(), p]));
    res.json({
      items: items.map(balance => ({
        ...balance,
        variant: variantById.get(balance.variantId.toString()),
        product: productById.get(variantById.get(balance.variantId.toString())?.productId.toString() ?? ""),
        quantityAvailable: balance.quantityOnHand - balance.quantityReserved
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  } catch (error) { next(error); }
});

catalogueRouter.get("/inventory/transactions", requirePermission("inventory:read"), async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (req.query.variantId && mongoose.isValidObjectId(String(req.query.variantId))) {
      filter.variantId = req.query.variantId;
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const transactions = await InventoryTransaction.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    res.json({ transactions });
  } catch (error) { next(error); }
});
