import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Notification } from "../models/Notification.js";
import { NotificationPreference } from "../models/NotificationPreference.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace } from "../middleware/workspaceAccess.js";

export const notificationsRouter = Router();
notificationsRouter.use(authenticate, requireWorkspace);

const categories = ["orders", "payments", "inventory", "delivery", "workspace", "personal"] as const;

notificationsRouter.get("/", async (req, res, next) => {
  try {
    const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = {
      workspaceId: req.auth!.workspaceId, userId: req.auth!.userId
    };
    if (req.query.unreadOnly === "true") filter.readAt = { $exists: false };
    if (typeof req.query.category === "string" && categories.includes(req.query.category as typeof categories[number])) {
      filter.category = req.query.category;
    }
    const [notifications, total, unread] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({
        workspaceId: req.auth!.workspaceId, userId: req.auth!.userId, readAt: { $exists: false }
      })
    ]);
    res.json({ notifications, unread, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

notificationsRouter.get("/unread-count", async (req, res, next) => {
  try {
    const unread = await Notification.countDocuments({
      workspaceId: req.auth!.workspaceId, userId: req.auth!.userId, readAt: { $exists: false }
    });
    res.json({ unread });
  } catch (error) { next(error); }
});

notificationsRouter.patch("/:notificationId/read", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.notificationId)) {
      res.status(400).json({ error: "Invalid notification ID" }); return;
    }
    const notification = await Notification.findOneAndUpdate({
      _id: req.params.notificationId, workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId
    }, { $set: { readAt: new Date() } }, { new: true }).lean();
    if (!notification) { res.status(404).json({ error: "Notification not found" }); return; }
    res.json({ notification });
  } catch (error) { next(error); }
});

notificationsRouter.post("/read-all", async (req, res, next) => {
  try {
    const result = await Notification.updateMany({
      workspaceId: req.auth!.workspaceId, userId: req.auth!.userId, readAt: { $exists: false }
    }, { $set: { readAt: new Date() } });
    res.json({ updated: result.modifiedCount });
  } catch (error) { next(error); }
});

notificationsRouter.get("/preferences", async (req, res, next) => {
  try {
    const preferences = await NotificationPreference.findOne({
      workspaceId: req.auth!.workspaceId, userId: req.auth!.userId
    }).lean();
    res.json({ preferences: preferences?.categories ?? {
      orders: true, payments: true, inventory: true, delivery: true, workspace: true, personal: true
    } });
  } catch (error) { next(error); }
});

notificationsRouter.patch("/preferences", async (req, res, next) => {
  try {
    const parsed = z.object({
      orders: z.boolean().optional(),
      payments: z.boolean().optional(),
      inventory: z.boolean().optional(),
      delivery: z.boolean().optional(),
      workspace: z.boolean().optional(),
      personal: z.boolean().optional()
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide one or more valid notification preferences" }); return;
    }
    const preferences = await NotificationPreference.findOneAndUpdate({
      workspaceId: req.auth!.workspaceId, userId: req.auth!.userId
    }, { $set: Object.fromEntries(Object.entries(parsed.data).map(([key, value]) => [`categories.${key}`, value])) },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }).lean();
    res.json({ preferences: preferences?.categories });
  } catch (error) { next(error); }
});

export default notificationsRouter;
