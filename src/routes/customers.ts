import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Customer } from "../models/Customer.js";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const customersRouter = Router();
customersRouter.use(authenticate, requireWorkspace);

const normalizePhone = (phone: string) => phone.replace(/[^0-9]/g, "");
const addressInput = z.object({
  label: z.string().trim().max(60).optional(),
  recipientName: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().min(3).max(1000),
  zone: z.string().trim().max(120).optional(),
  isDefault: z.boolean().optional()
});

customersRouter.get("/", requirePermission("customers:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const escaped = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: { $regex: escaped, $options: "i" } },
        { phone: { $regex: escaped, $options: "i" } },
        { email: { $regex: escaped, $options: "i" } }
      ];
    }
    const [customers, total] = await Promise.all([
      Customer.find(filter).sort({ lastOrderAt: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Customer.countDocuments(filter)
    ]);
    res.json({ customers, page, limit, total, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

customersRouter.post("/", requirePermission("customers:write"), async (req, res, next) => {
  try {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160),
      phone: z.string().trim().min(5).max(40),
      email: z.string().email().max(254).optional(),
      addresses: z.array(addressInput).max(30).optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(30).optional()
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid customer", details: parsed.error.flatten() }); return; }
    const normalizedPhone = normalizePhone(parsed.data.phone);
    if (normalizedPhone.length < 5) { res.status(400).json({ error: "Enter a valid customer phone number" }); return; }
    const customer = await Customer.create({
      ...parsed.data, normalizedPhone, workspaceId: req.auth!.workspaceId,
      createdBy: req.auth!.userId, updatedBy: req.auth!.userId
    });
    res.status(201).json({ customer });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) { res.status(409).json({ error: "A customer with this phone number already exists in this workspace" }); return; }
    next(error);
  }
});

customersRouter.get("/:customerId", requirePermission("customers:read"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.customerId)) { res.status(400).json({ error: "Invalid customer ID" }); return; }
    const customer = await Customer.findOne({ _id: req.params.customerId, workspaceId: req.auth!.workspaceId }).lean();
    if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
    const orders = await Order.find({ workspaceId: req.auth!.workspaceId, customerId: customer._id })
      .sort({ createdAt: -1 }).limit(100).lean();
    const payments = orders.length ? await Payment.find({
      workspaceId: req.auth!.workspaceId, orderId: { $in: orders.map(order => order._id) }
    }).sort({ createdAt: -1 }).lean() : [];
    res.json({ customer, orders, payments });
  } catch (error) { next(error); }
});

customersRouter.patch("/:customerId", requirePermission("customers:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.customerId)) { res.status(400).json({ error: "Invalid customer ID" }); return; }
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      phone: z.string().trim().min(5).max(40).optional(),
      email: z.string().email().max(254).nullable().optional(),
      addresses: z.array(addressInput).max(30).optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(30).optional()
    }).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data ?? {}).length) {
      res.status(400).json({ error: "Provide valid customer fields to update", details: parsed.success ? undefined : parsed.error.flatten() }); return;
    }
    const update: Record<string, unknown> = { ...parsed.data, updatedBy: req.auth!.userId };
    if (parsed.data.phone) {
      const normalizedPhone = normalizePhone(parsed.data.phone);
      if (normalizedPhone.length < 5) { res.status(400).json({ error: "Enter a valid customer phone number" }); return; }
      update.normalizedPhone = normalizedPhone;
    }
    const customer = await Customer.findOneAndUpdate(
      { _id: req.params.customerId, workspaceId: req.auth!.workspaceId },
      { $set: update }, { new: true, runValidators: true }
    );
    if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
    res.json({ customer });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) { res.status(409).json({ error: "A customer with this phone number already exists in this workspace" }); return; }
    next(error);
  }
});

customersRouter.post("/:customerId/notes", requirePermission("customers:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.customerId)) { res.status(400).json({ error: "Invalid customer ID" }); return; }
    const parsed = z.object({ body: z.string().trim().min(1).max(3000) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "A note of 1–3000 characters is required" }); return; }
    const customer = await Customer.findOneAndUpdate(
      { _id: req.params.customerId, workspaceId: req.auth!.workspaceId },
      { $push: { notes: { body: parsed.data.body, createdBy: req.auth!.userId } }, $set: { updatedBy: req.auth!.userId } },
      { new: true, runValidators: true }
    );
    if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
    res.status(201).json({ customer });
  } catch (error) { next(error); }
});
