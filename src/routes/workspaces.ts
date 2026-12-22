import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { Workspace } from "../models/Workspace.js";
import { AuditLog } from "../models/AuditLog.js";
import { notifyWorkspace } from "../services/notifications.js";
import { WorkspaceMembership } from "../models/WorkspaceMembership.js";
import { User } from "../models/User.js";
import { WorkspaceInvitation } from "../models/WorkspaceInvitation.js";
import { sendAccountEmail } from "../services/email.js";
import { env } from "../config/env.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requireRoles } from "../middleware/workspaceAccess.js";

export const workspaceRouter = Router();
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  currency: z.string().trim().length(3).default("KES"),
  timezone: z.string().trim().min(3).max(80).default("Africa/Nairobi")
});
const inviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "manager", "staff", "viewer"]),
  permissions: z.array(z.string().trim().min(2).max(80)).max(40).default([])
});
const inviteTokenSchema = z.object({ token: z.string().min(32).max(256) });
const hashInvitationToken = (token: string) => createHash("sha256").update(token).digest("hex");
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


workspaceRouter.post("/invitations", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid invitation details", details: parsed.error.flatten() });
      return;
    }
    if (req.membership!.role === "admin" &&
      (parsed.data.role === "admin" || parsed.data.permissions.includes("*"))) {
      res.status(403).json({ error: "Administrators cannot invite another administrator or grant wildcard permissions" });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    const existingUser = await User.findOne({ email, status: "active" }).select("_id");
    if (existingUser) {
      const existingMembership = await WorkspaceMembership.findOne({
        workspaceId: req.auth!.workspaceId, userId: existingUser._id, status: "active"
      });
      if (existingMembership) {
        res.status(409).json({ error: "This user is already a workspace member" });
        return;
      }
    }
    const workspace = await Workspace.findById(req.auth!.workspaceId).select("name");
    if (!workspace) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const rawToken = randomBytes(32).toString("base64url");
    await WorkspaceInvitation.updateMany({
      workspaceId: req.auth!.workspaceId, email,
      acceptedAt: { $exists: false }, revokedAt: { $exists: false }
    }, { $set: { revokedAt: new Date() } });
    const invitation = await WorkspaceInvitation.create({
      workspaceId: req.auth!.workspaceId,
      email,
      role: parsed.data.role,
      permissions: parsed.data.permissions,
      tokenHash: hashInvitationToken(rawToken),
      invitedBy: req.auth!.userId,
      expiresAt: new Date(Date.now() + 7 * 86400000)
    });
    await AuditLog.create({
      workspaceId: req.auth!.workspaceId, actorUserId: req.auth!.userId,
      action: "workspace.invitation.created", targetType: "invitation",
      targetId: invitation._id, metadata: { email, role: parsed.data.role, permissions: parsed.data.permissions }
    });
    const link = `${(env.APP_URL ?? "http://localhost:8081").replace(/\/$/, "")}/accept-invitation?token=${encodeURIComponent(rawToken)}`;
    void notifyWorkspace({
      workspaceId: req.auth!.workspaceId!, category: "workspace", type: "workspace.invitation.created",
      title: "Workspace invitation created", body: `An invitation was created for ${email}.`,
      data: { email, role: parsed.data.role }, excludeUserId: req.auth!.userId
    }).catch(error => console.error("Workspace invitation notification failed", error));
    await sendAccountEmail(email, `Invitation to join ${workspace.name} on EYRA`,
      `<p>You have been invited to join <strong>${workspace.name}</strong> on EYRA.</p><p><a href="${link}">Accept invitation</a></p><p>This invitation expires in 7 days.</p>`);
    res.status(201).json({ message: "Invitation sent", email, role: parsed.data.role, expiresInDays: 7 });
  } catch (error) { next(error); }
});

workspaceRouter.post("/invitations/accept", async (req, res, next) => {
  try {
    const parsed = inviteTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid or expired invitation" });
      return;
    }
    const user = await User.findOne({ _id: req.auth!.userId, status: "active", emailVerifiedAt: { $exists: true } });
    if (!user) {
      res.status(403).json({ error: "A verified active account is required" });
      return;
    }
    const invitationQuery = {
      tokenHash: hashInvitationToken(parsed.data.token),
      email: user.email.toLowerCase(),
      acceptedAt: { $exists: false },
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() }
    };
    const pendingInvitation = await WorkspaceInvitation.findOne(invitationQuery);
    if (!pendingInvitation) {
      res.status(400).json({ error: "Invalid, expired, revoked, or email-mismatched invitation" });
      return;
    }
    const workspace = await Workspace.findOne({ _id: pendingInvitation.workspaceId, status: "active" }).select("_id name type settings");
    if (!workspace) {
      res.status(400).json({ error: "Workspace is no longer available" });
      return;
    }
    const existing = await WorkspaceMembership.findOne({
      workspaceId: workspace._id, userId: user._id
    });
    if (existing?.status === "active") {
      res.status(409).json({ error: "You are already a member of this workspace" });
      return;
    }
    const invitation = await WorkspaceInvitation.findOneAndUpdate(
      { ...invitationQuery, _id: pendingInvitation._id },
      { $set: { acceptedAt: new Date() } },
      { new: true }
    );
    if (!invitation) {
      res.status(409).json({ error: "Invitation has already been used" });
      return;
    }
    const membership = await WorkspaceMembership.findOneAndUpdate(
      { workspaceId: workspace._id, userId: user._id },
      { $set: { role: invitation.role, permissions: invitation.permissions, status: "active" } },
      { upsert: true, new: true, runValidators: true }
    );
    await AuditLog.create({
      workspaceId: workspace._id, actorUserId: user._id,
      action: "workspace.member.joined", targetType: "membership",
      targetId: membership._id, metadata: { role: invitation.role, invitedBy: invitation.invitedBy }
    });
    void notifyWorkspace({
      workspaceId: workspace._id, category: "workspace", type: "workspace.member.joined",
      title: "New workspace member", body: `${user.displayName} joined the workspace as ${invitation.role}.`,
      data: { userId: user._id.toString(), role: invitation.role }, excludeUserId: user._id
    }).catch(error => console.error("Workspace member notification failed", error));
    res.json({
      message: "Workspace invitation accepted",
      workspace: { id: workspace.id, name: workspace.name, type: workspace.type, settings: workspace.settings },
      role: invitation.role
    });
  } catch (error) { next(error); }
});


workspaceRouter.get("/invitations", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    const invitations = await WorkspaceInvitation.find({
      workspaceId: req.auth!.workspaceId,
      acceptedAt: { $exists: false },
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() }
    }).select("email role permissions invitedBy expiresAt createdAt").sort({ createdAt: -1 }).lean();
    res.json({ invitations });
  } catch (error) { next(error); }
});

workspaceRouter.delete("/invitations/:invitationId", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invitationId)) {
      res.status(400).json({ error: "Invalid invitation ID" }); return;
    }
    const invitation = await WorkspaceInvitation.findOne({
      _id: req.params.invitationId, workspaceId: req.auth!.workspaceId,
      acceptedAt: { $exists: false }, revokedAt: { $exists: false }
    });
    if (!invitation) { res.status(404).json({ error: "Pending invitation not found" }); return; }
    invitation.revokedAt = new Date();
    await invitation.save();
    await AuditLog.create({
      workspaceId: req.auth!.workspaceId, actorUserId: req.auth!.userId,
      action: "workspace.invitation.revoked", targetType: "invitation",
      targetId: invitation._id, metadata: { email: invitation.email }
    });
    res.json({ message: "Invitation revoked" });
  } catch (error) { next(error); }
});

workspaceRouter.get("/audit", requireWorkspace, requireRoles("owner", "admin"), async (req, res, next) => {
  try {
    const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
    const [events, total] = await Promise.all([
      AuditLog.find({ workspaceId: req.auth!.workspaceId }).sort({ occurredAt: -1 })
        .skip((page - 1) * limit).limit(limit).lean(),
      AuditLog.countDocuments({ workspaceId: req.auth!.workspaceId })
    ]);
    res.json({ events, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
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
    const previous = { role: target.role, permissions: target.permissions };
    target.role = parsed.data.role;
    target.permissions = parsed.data.permissions;
    await target.save();
    await AuditLog.create({
      workspaceId: req.auth!.workspaceId, actorUserId: req.auth!.userId,
      action: "workspace.member.updated", targetType: "membership",
      targetId: target._id, metadata: { previous, role: target.role, permissions: target.permissions }
    });
    void notifyWorkspace({
      workspaceId: req.auth!.workspaceId!, category: "workspace", type: "workspace.member.updated",
      title: "Workspace access updated", body: "A workspace member role or permissions were updated.",
      data: { userId: target.userId.toString(), role: target.role }, excludeUserId: req.auth!.userId
    }).catch(error => console.error("Workspace access notification failed", error));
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
    await AuditLog.create({
      workspaceId: req.auth!.workspaceId, actorUserId: req.auth!.userId,
      action: "workspace.member.revoked", targetType: "membership",
      targetId: target._id, metadata: { userId: target.userId, role: target.role }
    });
    void notifyWorkspace({
      workspaceId: req.auth!.workspaceId!, category: "workspace", type: "workspace.member.revoked",
      title: "Workspace access revoked", body: "A member has been removed from this workspace.",
      data: { userId: target.userId.toString() }, excludeUserId: req.auth!.userId
    }).catch(error => console.error("Workspace revocation notification failed", error));
    res.json({ message: "Workspace access revoked" });
  } catch (error) { next(error); }
});
