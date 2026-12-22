import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { WorkspaceMembership } from "../models/WorkspaceMembership.js";
import { Workspace } from "../models/Workspace.js";

type Role = "owner" | "admin" | "manager" | "staff" | "viewer";

export const requireWorkspace: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const workspaceId = req.header("x-workspace-id");
    if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
      res.status(400).json({ error: "Valid x-workspace-id header required" });
      return;
    }
    const workspace = await Workspace.findOne({ _id: workspaceId, status: "active" }).select("_id").lean();
    if (!workspace) {
      res.status(404).json({ error: "Workspace not found or unavailable" });
      return;
    }
    const membership = await WorkspaceMembership.findOne({
      workspaceId, userId: req.auth.userId, status: "active"
    }).lean();
    if (!membership) {
      res.status(403).json({ error: "Workspace access denied" });
      return;
    }
    req.auth.workspaceId = new mongoose.Types.ObjectId(workspaceId);
    req.membership = {
      role: membership.role as Role,
      permissions: membership.permissions ?? []
    };
    next();
  } catch (error) {
    next(error);
  }
};

export function requireRoles(...allowed: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.membership || !allowed.includes(req.membership.role)) {
      res.status(403).json({ error: "Insufficient workspace role" });
      return;
    }
    next();
  };
}

export function requirePermission(permission: string): RequestHandler {
  return (req, res, next) => {
    const membership = req.membership;
    if (!membership || (!["owner", "admin"].includes(membership.role) &&
      !membership.permissions.includes(permission))) {
      res.status(403).json({ error: "Missing workspace permission" });
      return;
    }
    next();
  };
}
