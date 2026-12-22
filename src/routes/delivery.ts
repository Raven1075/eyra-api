import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { DeliveryZone } from "../models/DeliveryZone.js";
import { Order } from "../models/Order.js";
import { notifyWorkspace } from "../services/notifications.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";

export const deliveryRouter = Router();
deliveryRouter.use(authenticate, requireWorkspace);

const zoneInput = z.object({
  key: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  aliases: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  fee: z.number().finite().min(0),
  currency: z.string().trim().length(3).default("KES"),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(-10000).max(10000).default(0)
});
const zoneUpdate = zoneInput.partial().strict();

deliveryRouter.get("/zones", requirePermission("delivery:read"), async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (req.query.active === "true") filter.active = true;
    if (req.query.active === "false") filter.active = false;
    const zones = await DeliveryZone.find(filter).sort({ sortOrder: 1, name: 1 }).lean();
    res.json({ zones });
  } catch (error) { next(error); }
});

deliveryRouter.post("/zones/quote", requirePermission("delivery:read"), async (req, res, next) => {
  try {
    const parsed = z.object({ zoneId: z.string().refine(mongoose.isValidObjectId) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "A valid zoneId is required" }); return; }
    const zone = await DeliveryZone.findOne({
      _id: parsed.data.zoneId, workspaceId: req.auth!.workspaceId, active: true
    }).lean();
    if (!zone) { res.status(404).json({ error: "Delivery zone not found or inactive" }); return; }
    res.json({ quote: { zoneId: zone._id, zone: zone.name, fee: zone.fee, currency: zone.currency } });
  } catch (error) { next(error); }
});

deliveryRouter.post("/zones", requirePermission("delivery:write"), async (req, res, next) => {
  try {
    const parsed = zoneInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid delivery zone", details: parsed.error.flatten() }); return; }
    const zone = await DeliveryZone.create({ ...parsed.data, workspaceId: req.auth!.workspaceId, createdBy: req.auth!.userId });
    res.status(201).json({ zone });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) { res.status(409).json({ error: "A zone with this key already exists in the workspace" }); return; }
    next(error);
  }
});

deliveryRouter.patch("/zones/:zoneId", requirePermission("delivery:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.zoneId)) { res.status(400).json({ error: "Invalid zone ID" }); return; }
    const parsed = zoneUpdate.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide valid delivery zone fields to update" }); return;
    }
    const zone = await DeliveryZone.findOneAndUpdate(
      { _id: req.params.zoneId, workspaceId: req.auth!.workspaceId },
      { $set: parsed.data }, { new: true, runValidators: true }
    );
    if (!zone) { res.status(404).json({ error: "Delivery zone not found" }); return; }
    res.json({ zone });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) { res.status(409).json({ error: "A zone with this key already exists in the workspace" }); return; }
    next(error);
  }
});

const deliveryStatuses = ["pending", "ready", "assigned", "dispatched", "in_transit", "delivered", "failed", "returned"] as const;
const transitions: Record<typeof deliveryStatuses[number], readonly string[]> = {
  pending: ["ready", "assigned", "failed"],
  ready: ["assigned", "dispatched", "failed"],
  assigned: ["ready", "dispatched", "failed"],
  dispatched: ["in_transit", "delivered", "failed", "returned"],
  in_transit: ["delivered", "failed", "returned"],
  delivered: [],
  failed: ["ready", "assigned", "returned"],
  returned: ["ready"]
};

deliveryRouter.patch("/orders/:orderId", requirePermission("delivery:write"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.orderId)) { res.status(400).json({ error: "Invalid order ID" }); return; }
    const parsed = z.object({
      status: z.enum(deliveryStatuses).optional(),
      provider: z.enum(["internal", "courier", "pickup", "other"]).optional(),
      riderName: z.string().trim().max(160).optional(),
      riderPhone: z.string().trim().max(40).optional(),
      trackingReference: z.string().trim().max(160).optional(),
      note: z.string().trim().max(500).optional()
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide valid delivery update fields", details: parsed.success ? undefined : parsed.error.flatten() }); return;
    }
    const order = await Order.findOne({ _id: req.params.orderId, workspaceId: req.auth!.workspaceId });
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }
    if (!order.delivery) order.set("delivery", { status: "pending", timeline: [] });
    const delivery = order.delivery!;
    const current = (delivery.status ?? "pending") as typeof deliveryStatuses[number];
    const nextStatus = parsed.data.status;
    if (nextStatus && nextStatus !== current && !transitions[current].includes(nextStatus)) {
      res.status(409).json({ error: `Invalid delivery transition: ${current} to ${nextStatus}` }); return;
    }
    if (parsed.data.provider !== undefined) delivery.provider = parsed.data.provider;
    if (parsed.data.riderName !== undefined) delivery.riderName = parsed.data.riderName;
    if (parsed.data.riderPhone !== undefined) delivery.riderPhone = parsed.data.riderPhone;
    if (parsed.data.trackingReference !== undefined) delivery.trackingReference = parsed.data.trackingReference;
    if (nextStatus && nextStatus !== current) {
      delivery.status = nextStatus;
      delivery.timeline.push({
        status: nextStatus, note: parsed.data.note, actorId: req.auth!.userId, actorType: "user", occurredAt: new Date()
      } as never);
      if (nextStatus === "dispatched") delivery.dispatchedAt = new Date();
      if (nextStatus === "delivered") delivery.deliveredAt = new Date();
      if (nextStatus === "dispatched" || nextStatus === "delivered") {
        const orderStatus = nextStatus === "delivered" ? "delivered" : "dispatched";
        order.status = orderStatus;
      }
    } else if (parsed.data.note) {
      delivery.timeline.push({
        status: current, note: parsed.data.note, actorId: req.auth!.userId, actorType: "user", occurredAt: new Date()
      } as never);
    }
    order.updatedBy = req.auth!.userId;
    await order.save();
    if (nextStatus && nextStatus !== current) {
      void notifyWorkspace({
        workspaceId: order.workspaceId, category: "delivery", type: `delivery.${nextStatus}`,
        title: "Delivery status updated",
        body: `Delivery for order ${order.orderNumber} is now ${nextStatus.replace(/_/g, " ")}.`,
        data: { orderId: order._id.toString(), orderNumber: order.orderNumber, deliveryStatus: nextStatus }
      }).catch(error => console.error("Delivery notification failed", error));
    }
    res.json({ order });
  } catch (error) { next(error); }
});

deliveryRouter.get("/analytics", requirePermission("delivery:read"), async (req, res, next) => {
  try {
    const counts = await Order.aggregate([
      { $match: { workspaceId: new mongoose.Types.ObjectId(req.auth!.workspaceId) } },
      { $group: { _id: { $ifNull: ["$delivery.status", "pending"] }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]);
    const delivered = await Order.countDocuments({ workspaceId: req.auth!.workspaceId, "delivery.status": "delivered" });
    const failed = await Order.countDocuments({ workspaceId: req.auth!.workspaceId, "delivery.status": "failed" });
    res.json({ byStatus: counts, delivered, failed, totalTracked: counts.reduce((sum, item) => sum + item.count, 0) });
  } catch (error) { next(error); }
});
