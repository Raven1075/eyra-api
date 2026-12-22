import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Expense } from "../models/Expense.js";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const financeRouter = Router();
financeRouter.use(authenticate, requireWorkspace);

function dateRange(query: Record<string, unknown>) {
  const from = typeof query.from === "string" ? new Date(query.from) : undefined;
  const to = typeof query.to === "string" ? new Date(query.to) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return null;
  if (from && to && from > to) return null;
  if (to) to.setHours(23, 59, 59, 999);
  return { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
}

financeRouter.get("/summary", requirePermission("finance:read"), async (req, res, next) => {
  try {
    const range = dateRange(req.query as Record<string, unknown>);
    if (range === null) { res.status(400).json({ error: "Invalid date range" }); return; }
    const workspaceId = req.auth!.workspaceId;
    const orderMatch: Record<string, unknown> = { workspaceId };
    const expenseMatch: Record<string, unknown> = { workspaceId };
    const paymentMatch: Record<string, unknown> = { workspaceId };
    if (range && Object.keys(range).length) {
      orderMatch.createdAt = range;
      expenseMatch.incurredAt = range;
      paymentMatch.createdAt = range;
    }
    const [sales, orderCounts, expenseTotals, paymentTotals, topProducts] = await Promise.all([
      Order.aggregate([
        { $match: { ...orderMatch, paymentStatus: "paid" } },
        { $group: { _id: "$currency", revenue: { $sum: "$total" }, paidOrders: { $sum: 1 }, averageOrderValue: { $avg: "$total" } } }
      ]),
      Order.aggregate([
        { $match: orderMatch },
        { $group: { _id: "$paymentStatus", count: { $sum: 1 }, orderValue: { $sum: "$total" } } }
      ]),
      Expense.aggregate([
        { $match: expenseMatch },
        { $group: { _id: { currency: "$currency", status: "$status" }, amount: { $sum: "$amount" }, count: { $sum: 1 } } }
      ]),
      Payment.aggregate([
        { $match: paymentMatch },
        { $group: { _id: { currency: "$currency", status: "$status", provider: "$provider" }, amount: { $sum: "$amount" }, count: { $sum: 1 } } }
      ]),
      Order.aggregate([
        { $match: { ...orderMatch, paymentStatus: "paid" } },
        { $unwind: "$items" },
        { $group: { _id: { title: "$items.title", sku: "$items.sku" }, unitsSold: { $sum: "$items.quantity" }, sales: { $sum: "$items.lineTotal" } } },
        { $sort: { sales: -1 } }, { $limit: 10 }
      ])
    ]);
    res.json({
      period: { from: req.query.from ?? null, to: req.query.to ?? null },
      paidSalesByCurrency: sales,
      ordersByPaymentStatus: orderCounts,
      expensesByCurrencyAndStatus: expenseTotals,
      paymentsByCurrencyStatusAndProvider: paymentTotals,
      topProducts: topProducts.map(item => ({ title: item._id.title, sku: item._id.sku, unitsSold: item.unitsSold, sales: item.sales }))
    });
  } catch (error) { next(error); }
});

financeRouter.get("/payments", requirePermission("finance:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.status === "string") filter.status = req.query.status;
    if (typeof req.query.provider === "string") filter.provider = req.query.provider;
    const [payments, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Payment.countDocuments(filter)
    ]);
    res.json({ payments, page, limit, total, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

financeRouter.get("/expenses", requirePermission("finance:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.category === "string") filter.category = req.query.category;
    if (typeof req.query.status === "string") filter.status = req.query.status;
    const range = dateRange(req.query as Record<string, unknown>);
    if (range === null) { res.status(400).json({ error: "Invalid date range" }); return; }
    if (range && Object.keys(range).length) filter.incurredAt = range;
    const [expenses, total] = await Promise.all([
      Expense.find(filter).sort({ incurredAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Expense.countDocuments(filter)
    ]);
    res.json({ expenses, page, limit, total, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

financeRouter.post("/expenses", requirePermission("finance:write"), async (req, res, next) => {
  try {
    const parsed = z.object({
      category: z.string().trim().min(2).max(80),
      description: z.string().trim().min(2).max(240),
      amount: z.number().positive().max(1_000_000_000),
      currency: z.string().trim().length(3).default("KES"),
      incurredAt: z.string().datetime().optional(),
      status: z.enum(["paid", "unpaid"]).default("paid"),
      paymentMethod: z.enum(["mpesa", "bank_transfer", "card", "cash", "other"]).optional(),
      reference: z.string().trim().max(180).optional(),
      vendor: z.string().trim().max(160).optional(),
      notes: z.string().trim().max(2000).optional()
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid expense", details: parsed.error.flatten() }); return; }
    const expense = await Expense.create({
      ...parsed.data, incurredAt: parsed.data.incurredAt ? new Date(parsed.data.incurredAt) : new Date(),
      workspaceId: req.auth!.workspaceId, createdBy: req.auth!.userId, updatedBy: req.auth!.userId
    });
    res.status(201).json({ expense });
  } catch (error) { next(error); }
});

financeRouter.patch("/expenses/:expenseId", requirePermission("finance:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.expenseId)) { res.status(400).json({ error: "Invalid expense ID" }); return; }
    const parsed = z.object({
      category: z.string().trim().min(2).max(80).optional(),
      description: z.string().trim().min(2).max(240).optional(),
      amount: z.number().positive().max(1_000_000_000).optional(),
      currency: z.string().trim().length(3).optional(),
      incurredAt: z.string().datetime().optional(),
      status: z.enum(["paid", "unpaid"]).optional(),
      paymentMethod: z.enum(["mpesa", "bank_transfer", "card", "cash", "other"]).nullable().optional(),
      reference: z.string().trim().max(180).nullable().optional(),
      vendor: z.string().trim().max(160).nullable().optional(),
      notes: z.string().trim().max(2000).nullable().optional()
    }).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data ?? {}).length) { res.status(400).json({ error: "Provide valid expense fields to update" }); return; }
    const update: Record<string, unknown> = { ...parsed.data, updatedBy: req.auth!.userId };
    if (parsed.data.incurredAt) update.incurredAt = new Date(parsed.data.incurredAt);
    const expense = await Expense.findOneAndUpdate(
      { _id: req.params.expenseId, workspaceId: req.auth!.workspaceId },
      { $set: update }, { new: true, runValidators: true }
    );
    if (!expense) { res.status(404).json({ error: "Expense not found" }); return; }
    res.json({ expense });
  } catch (error) { next(error); }
});
