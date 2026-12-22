import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMembership } from "../models/WorkspaceMembership.js";
import { User } from "../models/User.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requireRoles } from "../middleware/workspaceAccess.js";

export const workspaceRouter = Router();
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  currency: z.string().trim().length(3).default("KES"),
  timezone: z.string().trim().min(3).max(80).default("Africa/Nairobi")
});
const roleSchema = z.object({
  role: z.enum(["admin", "manager", "staff", "viewer"]),
  permissions: z.array(z.string().trim().min(2).max(80)).max(40).default([])
});

workspaceRouter.use(authenticate);

workspaceRouter.get("/", async (req, res, next) => {
  try {
    const memberships = await WorkspaceMembership.find({
      userId: req.auth!.userId, status: "active"
    }).lean();
    const ids = memberships.map(item => item.workspaceId);
    const workspaces = await Workspace.find({ _id: { $in: ids }, status: "active" }).lean();
    const membershipById = new Map(memberships.map(item => [item.workspaceId.toString(), item]));
    res.json({
      workspaces: workspaces.map(workspace => {
        const membership = membershipById.get(workspace._id.toString())!;
        return {
          id: workspace._id,
          name: workspace.name,
          type: workspace.type,
          role: membership.role,
          permissions: membership.permissions ?? [],
          settings: workspace.settings
        };
      })
    });
  } catch (error) { next(error); }
});

workspaceRouter.post("/", async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid workspace details", details: parsed.error.flatten() });
      return;
    }
    const user = await User.findById(req.auth!.userId).select("status emailVerifiedAt");
    if (!user || user.status !== "active" || !user.emailVerifiedAt) {
      res.status(403).json({ error: "A verified active account is required" });
      return;
    }
    const workspace = await Workspace.create({
      name: parsed.data.name,
      type: "business",
      ownerUserId: req.auth!.userId,
      settings: { currency: parsed.data.currency.toUpperCase(), timezone: parsed.data.timezone }
    });
    try {
      await WorkspaceMembership.create({
        workspaceId: workspace._id,
        userId: req.auth!.userId,
        role: "owner",
        status: "active",
        permissions: ["*"]
      });
    } catch (error) {
      await Workspace.deleteOne({ _id: workspace._id });
      throw error;
    }
    res.status(201).json({
      workspace: {
        id: workspace.id, name: workspace.name, type: workspace.type,
        role: "owner", settings: workspace.settings
      }
    });
  } catch (error) { next(error); }
});

workspaceRouter.get("/current", requireWorkspace, async (req, res, next) => {
  try {
    const workspace = await Workspace.findOne({
      _id: req.auth!.workspaceId, status: "active"
    }).lean();
    if (!workspace) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    res.json({
      workspace: {
        id: workspace._id, name: workspace.name, type: workspace.type,
        settings: workspace.settings,
        membership: req.membership
      }
    });
  } catch (error) { next(error); }
});

workspaceRouter.get("/members", requireWorkspace, async (req, res, next) => {
  try {
    const members = await WorkspaceMembership.find({
      workspaceId: req.auth!.workspaceId, status: "active"
    }).lean();
    const users = await User.find({
      _id: { $in: members.map(member => member.userId) }
    }).select("displayName email").lean();
    const userById = new Map(users.map(user => [user._id.toString(), user]));
    res.json({
      members: members.map(member => {
        const user = userById.get(member.userId.toString());
        return {
          userId: member.userId,
          displayName: user?.displayName ?? "Unavailable user",
          email: user?.email,
          role: member.role,
          permissions: member.permissions ?? []
        };
      })
    });
  } catch (error) { next(error); }
});

workspaceRouter.patch("/members/:userId", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      res.status(400).json({ error: "Invalid member ID" });
      return;
    }
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid role or permissions", details: parsed.error.flatten() });
      return;
    }
    const target = await WorkspaceMembership.findOne({
      workspaceId: req.auth!.workspaceId,
      userId: req.params.userId,
      status: "active"
    });
    if (!target) {
      res.status(404).json({ error: "Active workspace member not found" });
      return;
    }
    if (target.role === "owner") {
      res.status(403).json({ error: "Ownership cannot be changed through this endpoint" });
      return;
    }
    if (req.membership!.role === "admin" && (target.role === "admin" || parsed.data.role === "admin" || parsed.data.permissions.includes("*"))) {
      res.status(403).json({ error: "Only the workspace owner can modify an administrator" });
      return;
    }
    target.role = parsed.data.role;
    target.permissions = parsed.data.permissions;
    await target.save();
    res.json({
      member: {
        userId: target.userId, role: target.role, permissions: target.permissions
      }
    });
  } catch (error) { next(error); }
});

workspaceRouter.delete("/members/:userId", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      res.status(400).json({ error: "Invalid member ID" });
      return;
    }
    const target = await WorkspaceMembership.findOne({
      workspaceId: req.auth!.workspaceId,
      userId: req.params.userId,
      status: "active"
    });
    if (!target) {
      res.status(404).json({ error: "Active workspace member not found" });
      return;
    }
    if (target.role === "owner" || target.userId.equals(req.auth!.userId)) {
      res.status(403).json({ error: "Owner or self-removal is not allowed here" });
      return;
    }
    if (req.membership!.role === "admin" && target.role === "admin") {
      res.status(403).json({ error: "Only the workspace owner can remove an administrator" });
      return;
    }
    target.status = "revoked";
    await target.save();
    res.json({ message: "Workspace access revoked" });
  } catch (error) { next(error); }
});
