import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Order } from "../models/Order.js";
import { DeliveryZone } from "../models/DeliveryZone.js";
import { Customer } from "../models/Customer.js";
import { Payment } from "../models/Payment.js";
import { Product } from "../models/Product.js";
import { ProductVariant } from "../models/ProductVariant.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryTransaction } from "../models/InventoryTransaction.js";
import { notifyWorkspace } from "../services/notifications.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const ordersRouter = Router();
ordersRouter.use(authenticate, requireWorkspace);

ordersRouter.post("/", requirePermission("orders:write"), async (req, res, next) => {
  const input = z.object({
    customer: z.object({ name: z.string().trim().min(2).max(160), phone: z.string().trim().min(5).max(40), email: z.string().email().max(254).optional() }),
    items: z.array(z.object({ variantId: z.string().refine(mongoose.isValidObjectId), quantity: z.number().int().min(1).max(1000) })).min(1).max(100),
    delivery: z.object({ address: z.string().max(1000).optional(), zone: z.string().max(120).optional(), zoneId: z.string().refine(mongoose.isValidObjectId).optional(), fee: z.number().min(0).default(0) }).default({}),
    paymentMethod: z.enum(["mpesa", "card", "cash_on_delivery"]),
    notes: z.string().max(5000).optional()
  }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Invalid order", details: input.error.flatten() }); return; }
  const session = await mongoose.startSession();
  const lowStockItems: Array<{ sku: string; available: number; reorderLevel: number }> = [];
  try {
    let created: any;
    await session.withTransaction(async () => {
      const lines = [];
      let subtotal = 0;
      for (const item of input.data.items) {
        const variant = await ProductVariant.findOne({ _id: item.variantId, workspaceId: req.auth!.workspaceId, status: "active" }).session(session);
        if (!variant) throw Object.assign(new Error("A selected product variant is unavailable"), { status: 404 });
        const product = await Product.findOne({ _id: variant.productId, workspaceId: req.auth!.workspaceId, status: "active" }).session(session);
        if (!product) throw Object.assign(new Error("A selected product is not available for sale"), { status: 409 });
        const balance = await InventoryBalance.findOne({ workspaceId: req.auth!.workspaceId, variantId: variant._id }).session(session);
        if (!balance || balance.quantityOnHand - balance.quantityReserved < item.quantity) {
          throw Object.assign(new Error(`Insufficient available stock for SKU ${variant.sku}`), { status: 409 });
        }
        balance.quantityReserved += item.quantity;
        await balance.save({ session });
        const availableAfterReservation = balance.quantityOnHand - balance.quantityReserved;
        if (availableAfterReservation <= balance.reorderLevel) {
          lowStockItems.push({ sku: variant.sku, available: availableAfterReservation, reorderLevel: balance.reorderLevel });
        }
        await InventoryTransaction.create([{
          workspaceId: req.auth!.workspaceId, variantId: variant._id, type: "reservation",
          quantityChange: 0, quantityAfter: balance.quantityOnHand,
          reason: "Order stock reservation", performedBy: req.auth!.userId
        }], { session });
        const lineTotal = variant.sellingPrice * item.quantity;
        subtotal += lineTotal;
        lines.push({
          productId: product._id, variantId: variant._id, title: product.title, sku: variant.sku,
          variantLabel: variant.label, quantity: item.quantity, unitPrice: variant.sellingPrice, lineTotal
        });
      }
      let deliveryFee = input.data.delivery.fee ?? 0;
      let deliveryZone: { _id: mongoose.Types.ObjectId; name: string; currency: string } | null = null;
      if (input.data.delivery.zoneId) {
        const zone = await DeliveryZone.findOne({
          _id: input.data.delivery.zoneId, workspaceId: req.auth!.workspaceId, active: true
        }).session(session).select("_id name fee currency").lean();
        if (!zone) throw Object.assign(new Error("Delivery zone not found or inactive"), { status: 404 });
        if (zone.currency !== "KES") throw Object.assign(new Error("Order currency and delivery zone currency must match"), { status: 409 });
        deliveryZone = { _id: zone._id, name: zone.name, currency: zone.currency };
        deliveryFee = zone.fee;
      }
      const orderNumber = `EY-${new Date().toISOString().slice(0,10).replace(/-/g,"")}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`;
      const normalizedPhone = input.data.customer.phone.replace(/[^0-9]/g, "");
      const customerFields: Record<string, unknown> = {
        name: input.data.customer.name,
        phone: input.data.customer.phone,
        updatedBy: req.auth!.userId
      };
      if (input.data.customer.email) customerFields.email = input.data.customer.email;
      const customer = await Customer.findOneAndUpdate(
        { workspaceId: req.auth!.workspaceId, normalizedPhone },
        {
          $set: customerFields,
          $setOnInsert: { workspaceId: req.auth!.workspaceId, normalizedPhone, createdBy: req.auth!.userId },
          $inc: { totalOrders: 1 }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true, session }
      );
      customer.lastOrderAt = new Date();
      await customer.save({ session });
      const [order] = await Order.create([{
        workspaceId: req.auth!.workspaceId, orderNumber, customerId: customer._id, customer: input.data.customer,
        delivery: { ...input.data.delivery, zone: deliveryZone?.name ?? input.data.delivery.zone, zoneId: deliveryZone?._id, fee: deliveryFee, status: "pending" }, items: lines,
        subtotal, deliveryFee, total: subtotal + deliveryFee,
        paymentMethod: input.data.paymentMethod,
        paymentStatus: input.data.paymentMethod === "cash_on_delivery" ? "unpaid" : "pending",
        status: "new", notes: input.data.notes, createdBy: req.auth!.userId, updatedBy: req.auth!.userId
      }], { session });
      if (!order) throw Object.assign(new Error("Order creation failed"), { status: 500 });
      if (input.data.paymentMethod !== "cash_on_delivery") {
        await Payment.create([{
          workspaceId: req.auth!.workspaceId, orderId: order._id,
          provider: input.data.paymentMethod === "mpesa" ? "mpesa" : "paystack",
          amount: order.total, currency: order.currency, status: "pending"
        }], { session });
      }
      created = order;
    });
    void notifyWorkspace({
      workspaceId: req.auth!.workspaceId!, category: "orders", type: "order.created",
      title: "New order received", body: `Order ${created.orderNumber} was created for ${created.currency} ${created.total.toLocaleString()}.`,
      data: { orderId: created._id.toString(), orderNumber: created.orderNumber }
    }).catch(error => console.error("Order notification failed", error));
    if (lowStockItems.length) {
      const uniqueItems = [...new Map(lowStockItems.map(item => [item.sku, item])).values()];
      void notifyWorkspace({
        workspaceId: req.auth!.workspaceId!, category: "inventory", type: "inventory.low_stock",
        title: "Low stock alert",
        body: uniqueItems.map(item => `${item.sku}: ${item.available} available (reorder at ${item.reorderLevel})`).join("; ").slice(0, 500),
        data: { orderId: created._id.toString(), items: uniqueItems }
      }).catch(error => console.error("Order low-stock notification failed", error));
    }
    res.status(201).json({ order: created });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status) { res.status(status).json({ error: (error as Error).message }); return; }
    next(error);
  } finally { await session.endSession(); }
});

ordersRouter.get("/", requirePermission("orders:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.status === "string") filter.status = req.query.status;
    if (typeof req.query.paymentStatus === "string") filter.paymentStatus = req.query.paymentStatus;
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter)
    ]);
    res.json({ orders, page, limit, total, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

ordersRouter.get("/:orderId", requirePermission("orders:read"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.orderId)) { res.status(400).json({ error: "Invalid order ID" }); return; }
    const order = await Order.findOne({ _id: req.params.orderId, workspaceId: req.auth!.workspaceId }).lean();
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }
    const payments = await Payment.find({ orderId: order._id, workspaceId: req.auth!.workspaceId }).sort({ createdAt: -1 }).lean();
    res.json({ order, payments });
  } catch (error) { next(error); }
});

ordersRouter.patch("/:orderId/status", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(["new", "processing", "ready", "dispatched", "delivered", "on_hold", "cancelled"]) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid order status" }); return; }
    const order = await Order.findOneAndUpdate(
      { _id: req.params.orderId, workspaceId: req.auth!.workspaceId },
      { $set: { status: parsed.data.status, updatedBy: req.auth!.userId } },
      { new: true, runValidators: true }
    );
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }
    res.json({ order });
  } catch (error) { next(error); }
});
